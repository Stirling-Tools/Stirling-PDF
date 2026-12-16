// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { beforeEach, expect, it, vi } from "vitest";
import SignRequestPanel from "@editor/components/tools/certSign/panels/SignRequestPanel";
import type { SigningRequestData } from "@editor/hooks/signing/useSigningSessionController";

const { setOverlay, addFiles, t } = vi.hoisted(() => ({
  setOverlay: vi.fn(),
  addFiles: vi.fn(),
  t: (key: string, fallback?: string, values?: Record<string, string>) =>
    (fallback ?? key).replace(/{{(\w+)}}/g, (_, name) => values?.[name] ?? ""),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t }) }));
vi.mock("@editor/contexts/SigningOverlayContext", () => ({
  useSigningOverlay: () => ({ setOverlay }),
}));
vi.mock("@editor/contexts/ViewerContext", () => ({
  useViewer: () => ({ scrollActions: { scrollToPage: vi.fn() } }),
}));
vi.mock("@editor/contexts/file/fileHooks", () => ({
  useFileActions: () => ({ actions: { addFiles } }),
}));
vi.mock("@editor/components/tools/certSign/panels/SignControlsPanel", () => ({
  default: () => <div>Visible mark editor</div>,
}));
const certificate = vi.hoisted(() => ({
  canSubmit: false,
  submit: vi.fn(),
}));
vi.mock("@editor/components/tools/certSign/panels/useCertSignSuite", () => ({
  useCertSignSuite: () => ({
    fields: <div>Certificate fields</div>,
    canSubmit: certificate.canSubmit,
    signing: false,
    submit: certificate.submit,
  }),
}));

beforeEach(() => vi.clearAllMocks());

function setup(
  status: SigningRequestData["signRequest"]["myStatus"] = "PENDING",
  finalized = false,
) {
  const data: SigningRequestData = {
    signRequest: {
      sessionId: "demo",
      documentName: "agreement.pdf",
      ownerUsername: "Alice",
      message: "Please check the second page.",
      dueDate: "2026-10-12",
      createdAt: "2026-10-01T10:00:00Z",
      myStatus: status,
      finalized,
    },
    pdfFile: new File(["pdf"], "agreement.pdf"),
    canSign: !finalized && status !== "SIGNED" && status !== "DECLINED",
    onSign: vi.fn(),
    onDecline: vi.fn(),
    onRefresh: vi.fn().mockResolvedValue(undefined),
    onBack: vi.fn(),
  };
  const result = render(
    <MantineProvider>
      <SignRequestPanel data={data} />
    </MantineProvider>,
  );
  return { ...result, data };
}

it("shows the owner's message and a local-calendar due date", () => {
  const { container } = setup();
  expect(
    screen.getByRole("heading", { name: "agreement.pdf" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Please check the second page.")).toBeInTheDocument();
  expect(
    container.querySelector('time[datetime="2026-10-12"]'),
  ).toHaveTextContent(`Due ${new Date(2026, 9, 12).toLocaleDateString()}`);
});

it("directs an owner back to their session after submitting their own signature", () => {
  const { data, rerender } = setup("SIGNED");
  expect(
    screen.queryByRole("button", { name: "Manage signing session" }),
  ).not.toBeInTheDocument();
  data.onManageSession = vi.fn();
  rerender(
    <MantineProvider>
      <SignRequestPanel data={data} />
    </MantineProvider>,
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Return to your session",
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Manage signing session" }),
  );
  expect(data.onManageSession).toHaveBeenCalledOnce();
});

it("releases its own viewer on unmount without clearing a replacement owner preview", () => {
  const { unmount, data } = setup();
  const participantOverlay = setOverlay.mock.calls.at(-1)![0];
  const ownerOverlay = { file: data.pdfFile, signaturePreviewsReadOnly: true };
  unmount();
  const releaseOverlay = setOverlay.mock.calls.at(-1)![0];
  expect(releaseOverlay(participantOverlay)).toBeNull();
  expect(releaseOverlay(ownerOverlay)).toBe(ownerOverlay);
});

const requireOf = (level: "drawn" | "certificate" | "both") =>
  localStorage.setItem(
    "stirling:sign:requirements-mock",
    JSON.stringify({ "agreement.pdf": { level, boxes: null } }),
  );

it("asks for both a signature and a certificate in two tabs", () => {
  localStorage.clear();
  certificate.canSubmit = true;
  setup();
  expect(screen.getByText("Certificate fields")).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Digital certificate" }));
  expect(screen.getByText("Certificate fields")).toBeVisible();
  // Nothing is placed yet, so the signature tab still holds it back.
  expect(
    screen.getByRole("button", { name: "Complete & Sign" }),
  ).toBeDisabled();
});

it("asks only for a certificate, and signs once it is ready", () => {
  requireOf("certificate");
  certificate.canSubmit = false;
  const { rerender, data } = setup();
  expect(screen.queryByRole("group", { name: "Signing steps" })).toBeNull();
  expect(screen.getByText("Certificate fields")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Complete & Sign" }),
  ).toBeDisabled();

  certificate.canSubmit = true;
  rerender(
    <MantineProvider>
      <SignRequestPanel data={data} />
    </MantineProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Complete & Sign" }));
  expect(certificate.submit).toHaveBeenCalledTimes(1);
  expect(data.onSign).not.toHaveBeenCalled();
  localStorage.clear();
});

it("asks only for a signature, leaving the seal to the server", () => {
  requireOf("drawn");
  setup();
  expect(screen.queryByText("Certificate fields")).toBeNull();
  expect(screen.getByText(/sealed with the organization/)).toBeVisible();
  localStorage.clear();
});

it.each([
  ["SIGNED", false, "Your signature is submitted"],
  ["DECLINED", false, "This request is closed"],
  ["PENDING", true, "Signed document"],
] as const)(
  "keeps %s requests read-only when finalized=%s",
  (status, finalized, heading) => {
    setup(status, finalized);
    expect(screen.getByRole("status")).toHaveTextContent(heading);
    expect(
      screen.queryByRole("button", { name: "Complete & Sign" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Decline Request" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Visible mark editor")).not.toBeInTheDocument();
    expect(setOverlay).toHaveBeenLastCalledWith(
      expect.objectContaining({ signaturePlacementMode: false }),
    );
  },
);

it("renders submitted marks separately from the participant's editable draft and supports refresh", async () => {
  const { data, rerender } = setup("SIGNED");
  data.signRequest = {
    ...data.signRequest,
    participants: [
      {
        id: 2,
        name: "Bob",
        status: "SIGNED",
        wetSignatures: [
          {
            type: "image",
            data: "data:image/png;base64,AA==",
            page: 0,
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.1,
          },
        ],
      },
    ],
  };
  rerender(
    <MantineProvider>
      <SignRequestPanel data={data} />
    </MantineProvider>,
  );
  const overlay = setOverlay.mock.calls.at(-1)![0];
  expect(overlay.readOnlySignaturePreviews).toHaveLength(1);
  expect(overlay.signaturePreviews).toBeUndefined();
  expect(screen.getByRole("list", { name: "Participants" })).toHaveTextContent(
    "Bob",
  );
  expect(
    screen.queryByRole("button", { name: /Remove Bob/ }),
  ).not.toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
  });
  expect(data.onRefresh).toHaveBeenCalledOnce();
  data.signRequest = { ...data.signRequest, finalized: true };
  rerender(
    <MantineProvider>
      <SignRequestPanel data={data} />
    </MantineProvider>,
  );
  expect(setOverlay.mock.calls.at(-1)![0].readOnlySignaturePreviews).toEqual(
    [],
  );
  expect(
    screen.queryByRole("button", { name: "Refresh preview" }),
  ).not.toBeInTheDocument();
});

it("clears an unfinished draft when the owner finalizes or closes access", () => {
  const { data, rerender } = setup();
  const clearPreviews = vi.fn();
  const overlay = setOverlay.mock.calls.at(-1)![0];
  overlay.signatureOverlayApiRef.current = { clearPreviews };
  data.canSign = false;
  data.signRequest = { ...data.signRequest, finalized: true };
  rerender(
    <MantineProvider>
      <SignRequestPanel data={data} />
    </MantineProvider>,
  );
  expect(clearPreviews).toHaveBeenCalledOnce();
  expect(setOverlay.mock.calls.at(-1)![0]).toEqual(
    expect.objectContaining({
      signaturePreviewsReadOnly: true,
      signaturePlacementMode: false,
      readOnlySignaturePreviews: [],
    }),
  );
});
