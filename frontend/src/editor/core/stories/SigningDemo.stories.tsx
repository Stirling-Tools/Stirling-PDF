import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { fireEvent, userEvent, within } from "storybook/test";
import App from "@editor/App";
import samplePdfUrl from "@editor/tests/test-fixtures/sample.pdf?url";
import {
  DEFAULT_OPTIONS,
  RECIPIENT_COLORS,
  type RequestField,
  type SignatureLevel,
  type SigningRequirements,
} from "@editor/utils/signingRequirements";

/*
 * Walkthroughs of the signing flows in the real app, each played step by step
 * against mocked endpoints. They are for showing the experience, not testing it.
 */

const REQUEST = {
  sessionId: "req-1",
  documentName: "agreement.pdf",
  ownerUsername: "alice",
  createdAt: "2026-12-01T09:00:00Z",
  dueDate: "",
  myStatus: "PENDING",
  finalized: false,
  participants: [
    { id: 1, name: "Priya Shah", status: "SIGNED" },
    { id: 2, name: "Jordan Ellis", status: "VIEWED" },
    { id: 3, name: "Marcus Lee", status: "PENDING" },
  ],
};

const PEOPLE = [
  {
    userId: 11,
    username: "priya",
    displayName: "Priya Shah",
    teamName: "Legal",
    enabled: true,
  },
  {
    userId: 12,
    username: "marcus",
    displayName: "Marcus Lee",
    teamName: "Finance",
    enabled: true,
  },
  {
    userId: 13,
    username: "sam",
    displayName: "Sam Okafor",
    teamName: "Operations",
    enabled: true,
  },
];

/** A typed signature, so signers have one ready to place. */
const SAVED_SIGNATURE = (() => {
  // icon-lint-allow: runtime-generated-svg -- a stand-in handwritten signature
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><text x="10" y="65" font-family="cursive" font-size="44" fill="#1d3a8a">Jordan Ellis</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
})();

function signingHandlers() {
  let signed = false;
  return [
    http.get("/api/v1/config/app-config", () =>
      HttpResponse.json({
        enableLogin: false,
        storageGroupSigningEnabled: true,
        serverCertificateEnabled: true,
      }),
    ),
    http.get("/api/v1/user/users", () => HttpResponse.json(PEOPLE)),
    http.get("/api/v1/proprietary/signatures*", () =>
      HttpResponse.json({}, { status: 404 }),
    ),
    http.get("/api/v1/security/cert-sign/sessions", () =>
      HttpResponse.json([]),
    ),
    http.post("/api/v1/security/cert-sign/sessions", () =>
      HttpResponse.json({ sessionId: "new-session" }),
    ),
    http.get("/api/v1/security/cert-sign/sign-requests", () =>
      HttpResponse.json(signed ? [] : [REQUEST]),
    ),
    http.get("/api/v1/security/cert-sign/sign-requests/req-1", () =>
      HttpResponse.json(
        signed
          ? { ...REQUEST, message: "Please sign by Friday", myStatus: "SIGNED" }
          : { ...REQUEST, message: "Please sign by Friday", canSign: true },
      ),
    ),
    http.get(
      "/api/v1/security/cert-sign/sign-requests/req-1/document",
      async () => {
        const bytes = await (await fetch(samplePdfUrl)).arrayBuffer();
        return new HttpResponse(bytes, {
          headers: { "Content-Type": "application/pdf" },
        });
      },
    ),
    http.post("/api/v1/security/cert-sign/sign-requests/req-1/sign", () => {
      signed = true;
      return HttpResponse.json({});
    }),
  ];
}

/** Each walkthrough starts from an empty library and only the state it seeds. */
async function resetBrowserState(requirements?: SigningRequirements) {
  localStorage.clear();
  localStorage.setItem(
    "stirling:saved-signatures:v1",
    JSON.stringify([
      {
        id: "sig-1",
        type: "text",
        label: "Jordan",
        scope: "localStorage",
        dataUrl: SAVED_SIGNATURE,
        signerName: "Jordan Ellis",
        fontFamily: "Helvetica",
        fontSize: 24,
        textColor: "#000000",
        createdAt: 1,
        updatedAt: 1,
      },
    ]),
  );
  localStorage.setItem("stirling:sign:default-signature-id", "sig-1");
  if (requirements) {
    localStorage.setItem(
      "stirling:sign:requirements-mock",
      JSON.stringify({ [REQUEST.documentName]: requirements }),
    );
  }
  const databases = (await indexedDB.databases?.()) ?? [];
  await Promise.all(
    databases.map(
      ({ name }) =>
        name &&
        new Promise((resolve) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = request.onerror = request.onblocked = resolve;
        }),
    ),
  );
}

/** What the requester asked of whoever opens the request. */
function askedFor(
  level: SignatureLevel,
  options: {
    role?: "signer" | "approver";
    boxes?: RequestField["kind"][];
  } = {},
): SigningRequirements {
  return {
    ordered: false,
    recipients: [
      {
        key: "everyone",
        label: "",
        role: options.role ?? "signer",
        level,
        color: RECIPIENT_COLORS[1],
      },
    ],
    fields: (options.boxes ?? []).map((kind, index) => ({
      id: `box-${index}`,
      recipientKey: "everyone",
      kind,
      pageIndex: 0,
      x: 0.12 + index * 0.4,
      y: 0.55,
      width: 0.26,
      height: 0.09,
    })),
    options: { ...DEFAULT_OPTIONS, consent: false },
  };
}

const pause = (ms = 1200) => new Promise((resolve) => setTimeout(resolve, ms));
const screen = () => within(document.body);
const LONG = { timeout: 30_000 };

/** Clicks the document page at a fraction of its width and height, as a person would. */
async function clickPage(fx: number, fy: number) {
  const pdfPage = await waitFor(() =>
    document.querySelector<HTMLElement>(
      ".signing-workspace__preview [data-page-index]",
    ),
  );
  const rect = pdfPage.getBoundingClientRect();
  const clientX = rect.left + rect.width * fx;
  const clientY =
    rect.top + Math.min(rect.height * fy, window.innerHeight - rect.top - 80);
  const target = document.elementFromPoint(clientX, clientY) ?? pdfPage;
  fireEvent.mouseMove(target, { clientX, clientY });
  await pause(400);
  fireEvent.click(target, { clientX, clientY });
}

async function waitFor<T>(
  find: () => T | null | undefined,
  timeout = 30_000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() - start > timeout)
      throw new Error("Timed out waiting for the page");
    await pause(200);
  }
}

async function openSignMenu() {
  await userEvent.click(
    (await screen().findAllByRole("button", { name: "Sign" }, LONG))[0],
  );
  return within(await screen().findByRole("dialog", { name: "Sign" }));
}

async function openIncomingRequest() {
  const menu = await openSignMenu();
  await pause();
  await userEvent.click(
    (await menu.findAllByText(REQUEST.documentName, {}, LONG))[0],
  );
  await screen().findByRole(
    "button",
    { name: /Complete & Sign|Approve/ },
    LONG,
  );
  await waitFor(() =>
    document.querySelector(".signing-workspace__preview [data-page-index]"),
  );
  await pause(1500);
}

async function applyToNextBox() {
  const apply = await screen().findAllByRole("button", { name: "Apply" }, LONG);
  await waitFor(() => !apply[0].hasAttribute("disabled") || null);
  await userEvent.click(apply[0]);
}

async function completeSigning() {
  const button = await screen().findByRole("button", {
    name: /Complete & Sign|Approve/,
  });
  await waitFor(() => !button.hasAttribute("disabled") || null);
  await userEvent.click(button);
}

const meta = {
  title: "Demos/Signing",
  component: App,
  tags: ["!test"],
  // Pinned to the window, so focusing a field never scrolls the frame away.
  decorators: [
    (Story) => (
      <div style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
        <Story />
      </div>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    msw: { handlers: signingHandlers() },
    // Paced walkthroughs to watch, longer than a visual snapshot waits for.
    chromatic: { disableSnapshot: true },
  },
} satisfies Meta<typeof App>;
export default meta;

type Story = StoryObj<typeof meta>;

/** The requester picks a PDF, adds people, sets their order, places fields and sends. */
export const RequestSignatures: Story = {
  name: "1. Request signatures",
  loaders: [() => resetBrowserState()],
  play: async ({ step }) => {
    await step("Open a PDF", async () => {
      await userEvent.click(
        await screen().findByTestId("files-button", {}, LONG),
      );
      const bytes = await (await fetch(samplePdfUrl)).blob();
      const input = await waitFor(() =>
        document.querySelector<HTMLInputElement>('[data-testid="file-input"]'),
      );
      await userEvent.upload(
        input,
        new File([bytes], "sample.pdf", { type: "application/pdf" }),
      );
      await screen().findAllByText("sample.pdf", {}, LONG);
      await pause();
    });
    await step("Choose Request signatures from the Sign menu", async () => {
      const menu = await openSignMenu();
      await pause();
      await userEvent.click(
        menu.getByRole("button", { name: "Request signatures" }),
      );
      await waitFor(() =>
        document.querySelector(".signing-workspace__preview [data-page-index]"),
      );
      await pause(1500);
    });
    await step(
      "Add two colleagues and an outside signer by email",
      async () => {
        const add = await screen().findByRole("textbox", {
          name: "Add a person or email",
        });
        for (const name of ["Priya Shah", "Marcus Lee"]) {
          await userEvent.click(add);
          await pause(500);
          await userEvent.click(await screen().findByRole("option", { name }));
          await pause(700);
        }
        await userEvent.type(add, "client@acme.com", { delay: 40 });
        await userEvent.click(
          await screen().findByRole("option", {
            name: /Invite client@acme.com/,
          }),
        );
        await pause();
      },
    );
    await step(
      "Make them sign in order, and the client approve instead",
      async () => {
        await userEvent.click(screen().getByText("Sign in order"));
        await pause();
        await userEvent.click(
          screen().getByRole("textbox", { name: "Role of client@acme.com" }),
        );
        await userEvent.click(
          await screen().findByRole("option", { name: "Approver" }),
        );
        await pause();
      },
    );
    await step("Place a signature and the date for Priya", async () => {
      await userEvent.click(
        screen().getByRole("button", { name: "Signature" }),
      );
      await pause(600);
      await clickPage(0.7, 0.5);
      await pause(800);
      await userEvent.click(
        screen().getByRole("button", { name: "Date signed" }),
      );
      await pause(600);
      await clickPage(0.7, 0.62);
      await pause();
    });
    await step("Place initials for Marcus", async () => {
      await userEvent.click(
        screen().getByRole("radio", { name: "Marcus Lee" }),
      );
      await pause(600);
      await userEvent.click(screen().getByRole("button", { name: "Initials" }));
      await pause(600);
      await clickPage(0.25, 0.5);
      await pause(1500);
    });
    await step(
      "Add a message, due date reminders and identity checks",
      async () => {
        await userEvent.click(
          screen().getByRole("button", { name: "Message, dates and security" }),
        );
        await pause(600);
        await userEvent.type(
          screen().getByRole("textbox", { name: "Message" }),
          "Hi both, please sign the renewal by Friday.",
          { delay: 25 },
        );
        await userEvent.click(screen().getByText("Confirm who they are"));
        await pause(2000);
      },
    );
    await step("Send it", async () => {
      await userEvent.click(screen().getByTestId("send-signing-request"));
      await pause(2000);
    });
  },
};

/** The requester asked only for a drawn signature; the organization's certificate seals it. */
export const SignWithSignature: Story = {
  name: "2. Sign: signature only",
  loaders: [() => resetBrowserState(askedFor("drawn"))],
  play: async ({ step }) => {
    await step("Open the request from the Sign menu", openIncomingRequest);
    await step("Click the page to place your saved signature", async () => {
      await clickPage(0.4, 0.45);
      await pause(1500);
    });
    await step("Complete and sign", async () => {
      await completeSigning();
      await pause(2000);
    });
  },
};

/** The requester asked only for a digital certificate, so there is nothing to place. */
export const SignWithCertificate: Story = {
  name: "3. Sign: digital certificate only",
  loaders: [() => resetBrowserState(askedFor("certificate"))],
  play: async ({ step }) => {
    await step("Open the request from the Sign menu", openIncomingRequest);
    await step("Look at the certificate choices", async () => {
      await userEvent.click(
        await screen().findByRole("radio", { name: /Upload/ }),
      );
      await pause(2500);
      await userEvent.click(
        await screen().findByRole("radio", { name: /Organization|Server/ }),
      );
      await pause(1500);
    });
    await step("Complete and sign", async () => {
      await completeSigning();
      await pause(2000);
    });
  },
};

/** Both are asked for: a tab for the signature and one for the certificate. */
export const SignWithBoth: Story = {
  name: "4. Sign: signature and certificate",
  loaders: [() => resetBrowserState(askedFor("both"))],
  play: async ({ step }) => {
    await step("Open the request from the Sign menu", openIncomingRequest);
    await step("Place a signature on the Sign tab", async () => {
      await clickPage(0.4, 0.45);
      await pause(1500);
    });
    await step("Check the Digital certificate tab", async () => {
      await userEvent.click(
        screen().getByRole("button", { name: /Digital certificate/ }),
      );
      await pause(2500);
    });
    await step("Complete and sign", async () => {
      await completeSigning();
      await pause(2000);
    });
  },
};

/** The requester placed boxes; the signer applies their signature to each and the list ticks it off. */
export const FillTheRequestersBoxes: Story = {
  name: "5. Sign: fill the boxes you were given",
  loaders: [
    () =>
      resetBrowserState(
        askedFor("drawn", { boxes: ["signature", "initials"] }),
      ),
  ],
  play: async ({ step }) => {
    await step(
      "Open the request: the boxes are waiting on the page",
      openIncomingRequest,
    );
    await step("Apply your signature to the signature box", async () => {
      await applyToNextBox();
      await pause(1500);
    });
    await step("Apply it to the initials box", async () => {
      await applyToNextBox();
      await pause(1500);
    });
    await step("Complete and sign", async () => {
      await completeSigning();
      await pause(2000);
    });
  },
};

/** An approver confirms the document without adding a signature. */
export const Approve: Story = {
  name: "6. Approve a request",
  loaders: [() => resetBrowserState(askedFor("both", { role: "approver" }))],
  play: async ({ step }) => {
    await step("Open the request from the Sign menu", openIncomingRequest);
    await step("Approve it", async () => {
      await pause(1000);
      await completeSigning();
      await pause(2000);
    });
  },
};
