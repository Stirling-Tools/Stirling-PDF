import type { StoryObj } from "@storybook/react-vite";
import { delay, http, HttpResponse, type RequestHandler } from "msw";
import { expect, userEvent, waitFor, within } from "storybook/test";
import {
  appConfig,
  fixtureResponse,
  toolPanelMeta,
  toolPanelServer,
} from "@editor/components/tools/toolPanelStory/toolPanelMeta";
import {
  choose,
  openStep,
  openTooltip,
  type PanelQueries,
  panelOf,
  type PlayContext,
  runToResults,
  STAGE_TIMEOUT,
  uploadToPanel,
} from "@editor/components/tools/toolPanelStory/toolPanelStoryPlay";
import {
  ToolPanelStory,
  type ToolPanelStoryProps,
} from "@editor/components/tools/toolPanelStory/ToolPanelStory";
import {
  cardSoftwareTokensOf,
  CERTS,
  defaultTokens,
  DEVICE_KEY_IDS,
  DEVICE_KEYS,
  type DeviceKeyId,
  ENTRA,
  GOV_ID,
  GUID,
  keychainList,
  MAC_CAPS,
  MAC_TOKEN_ONLY_CAPS,
  type MockBackend,
  type MockCert,
  type MockReply,
  NITRO_A,
  NITRO_B,
  nitroTokens,
  privateIdTokens,
  NO_TOKEN,
  OLD_CORP,
  OPENSC,
  PIN_OK,
  pinReply,
  remembered,
  storeList,
  storeListOf,
  tokenCerts,
  tokenOf,
  toInfo,
  WINDOWS_CAPS,
  YUBIKEY,
} from "@editor/components/tools/certSign/signerFixtures";
import { loadFixture } from "@editor/components/tools/toolPanelStory/fixtures";
import type {
  SignerStatus,
  StepPhase,
} from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import type { Pkcs11TokenInfo } from "@editor/services/hardwareSigningService";
import {
  forgetSigningHistory,
  loadRecentSigners,
  rememberSigner,
  rememberSignMode,
  type RecentSigner,
} from "@editor/services/recentSignerStore";

const meta = {
  title: "Tools/Sign with Certificate/Panel",
  ...toolPanelMeta("certSign"),
  // The tool reopens on the ID it last signed with, so one story's signature must not
  // reach the next.
  beforeEach: () => {
    forgetSigningHistory();
    return forgetSigningHistory;
  },
};
export default meta;

type Story = StoryObj<typeof meta>;

const serverCertificateOnly = appConfig({
  serverCertificateEnabled: true,
  hardwareSigningAvailable: false,
});

const everyCertificateSource = appConfig({
  serverCertificateEnabled: true,
  hardwareSigningAvailable: true,
});

const neverAnswers = async () => {
  await delay("infinite");
  return HttpResponse.json([]);
};

const signsSample = toolPanelServer(
  fixtureResponse("/api/v1/security/cert-sign", "signed-sample.pdf"),
);

const signRequests: FormData[] = [];
const recordsSignRequests = toolPanelServer(
  http.post("*/api/v1/security/cert-sign", async ({ request }) => {
    signRequests.push(await request.formData());
    const file = await loadFixture("signed-sample.pdf");
    return new HttpResponse(file, { headers: { "Content-Type": file.type } });
  }),
);

async function uploadP12(context: PlayContext) {
  await choose(context, "PKCS12");
  const panel = await uploadToPanel(context, "valid-test.p12");
  await panel.findByLabelText("Certificate Password", undefined, STAGE_TIMEOUT);
  await panel.findByRole(
    "checkbox",
    { name: "Show signature on page" },
    STAGE_TIMEOUT,
  );
  return panel;
}

async function showVisibleSignature(context: PlayContext) {
  const panel = await uploadP12(context);
  await userEvent.click(
    panel.getByRole("checkbox", { name: "Show signature on page" }),
  );
  await panel.findByText("Signature placement", undefined, STAGE_TIMEOUT);
  return panel;
}

/** Picks the Your name tile, which opens the placement step. */
async function showVisibleName(context: PlayContext) {
  const panel = await showVisibleSignature(context);
  await userEvent.click(panel.getByRole("button", { name: "Your name" }));
  return panel;
}

async function pickPem(context: PlayContext) {
  const panel = await choose(context, "PEM");
  await panel.findByRole(
    "button",
    { name: "Choose Private Key File" },
    STAGE_TIMEOUT,
  );
  return panel;
}

async function uploadPemKey(context: PlayContext) {
  await pickPem(context);
  const panel = await uploadToPanel(context, "valid-test-key.pem");
  await panel.findByRole(
    "button",
    { name: "Choose Certificate File" },
    STAGE_TIMEOUT,
  );
  return panel;
}

async function sign(context: PlayContext) {
  await uploadP12(context);
  await runToResults(context);
}

const HARDWARE = "*/api/v1/security/cert-sign/hardware";

type Reply = MockReply | "hang";

interface DeviceScene {
  backend?: MockBackend;
  capabilities?: Reply;
  /** Read on every request, so a story can plug a key in while it runs. */
  store?: () => Reply;
  keychain?: Reply;
  /** PIN-less token listing per card software path; the "next" backend only. */
  tokens?: (libraryPath: string) => Pkcs11TokenInfo[];
  pkcs11?: (
    pin: string | null,
    libraryPath: string,
    slot: number | null,
  ) => Reply;
  revision?: () => string;
}

async function answer(reply: Reply) {
  if (reply === "hang") return neverAnswers();
  return new HttpResponse(JSON.stringify(reply.json), {
    status: reply.status ?? 200,
    headers: { "Content-Type": "application/json" },
  });
}

const notFound = () => HttpResponse.json({}, { status: 404 });

/** A desktop backend that holds the scene's keys; unset parts answer like a Windows 11 laptop. */
function withDevice(scene: DeviceScene = {}, ...extra: RequestHandler[]) {
  return toolPanelServer(
    everyCertificateSource,
    ...deviceHandlers(scene),
    ...extra,
  );
}

/** The hardware endpoints alone, so the flavor's own app-config decides whether they are offered. */
function deviceHandlers(scene: DeviceScene): RequestHandler[] {
  const backend = scene.backend ?? "next";
  return [
    http.get(`${HARDWARE}/capabilities`, () =>
      answer(scene.capabilities ?? { json: WINDOWS_CAPS }),
    ),
    http.get(`${HARDWARE}/windows-certificates`, () =>
      answer(scene.store?.() ?? { json: storeList(backend) }),
    ),
    http.get(`${HARDWARE}/macos-certificates`, () =>
      answer(scene.keychain ?? { json: keychainList(backend) }),
    ),
    http.get(`${HARDWARE}/presence`, () =>
      backend === "next"
        ? HttpResponse.json({ revision: scene.revision?.() ?? "r1" })
        : notFound(),
    ),
    http.post(`${HARDWARE}/pkcs11-tokens`, async ({ request }) => {
      if (backend !== "next") return notFound();
      const { libraryPath } = (await request.json()) as { libraryPath: string };
      return HttpResponse.json(
        scene.tokens?.(libraryPath) ?? defaultTokens(libraryPath),
      );
    }),
    http.post(`${HARDWARE}/pkcs11-certificates`, async ({ request }) => {
      const { pin, libraryPath, slot } = (await request.json()) as {
        pin: string | null;
        libraryPath: string;
        slot: number | null;
      };
      return answer(
        scene.pkcs11?.(pin, libraryPath, slot) ??
          pinReply(pin, tokenCerts(backend), backend === "next"),
      );
    }),
  ];
}

/** A previous successful signature with `signer`, so the tool opens on its card. */
const signedBefore = (signer: RecentSigner) => () => {
  rememberSigner(signer);
  rememberSignMode("DEVICE");
};

const tokenSigner = (cert: MockCert) =>
  remembered(cert, "PKCS11", { pkcs11LibraryPath: OPENSC.path });

/** Today's backend never named a device, so nothing it remembered has one. */
const withoutDevice = (signer: RecentSigner): RecentSigner => ({
  ...signer,
  device: undefined,
});

async function signerStep(context: PlayContext) {
  const panel = await panelOf(context);
  return panel.findByTestId("signer-step", undefined, STAGE_TIMEOUT);
}

async function phaseIs(
  context: PlayContext,
  phase: StepPhase,
): Promise<PanelQueries> {
  const step = await signerStep(context);
  await waitFor(
    () => expect(step).toHaveAttribute("data-phase", phase),
    STAGE_TIMEOUT,
  );
  return within(step);
}

async function cardIs(
  context: PlayContext,
  status: SignerStatus,
): Promise<PanelQueries> {
  const step = within(await signerStep(context));
  const card = await step.findByTestId("signer-card", undefined, STAGE_TIMEOUT);
  await waitFor(
    () => expect(card).toHaveAttribute("data-status", status),
    STAGE_TIMEOUT,
  );
  return within(card);
}

async function chooseDevice(context: PlayContext) {
  await choose(context, "This device");
  return within(await signerStep(context));
}

/** The listed ID issued by `issuer`; same-name IDs differ only there. */
const idIssuedBy = (step: PanelQueries, issuer: string) =>
  step.findByRole("button", { name: new RegExp(issuer) }, STAGE_TIMEOUT);

async function yourIds(context: PlayContext) {
  await chooseDevice(context);
  const step = await phaseIs(context, "picker");
  await idIssuedBy(step, YUBIKEY.issuer);
  return step;
}

async function showCardSoftware(context: PlayContext) {
  const step = await chooseDevice(context);
  const link = await step.findByTestId(
    "signer-key-not-listed",
    undefined,
    STAGE_TIMEOUT,
  );
  await waitFor(() => expect(link).toBeEnabled(), STAGE_TIMEOUT);
  await userEvent.click(link);
  return step;
}

async function submitPin(card: PanelQueries, pin: string) {
  const field = card.getByTestId("signer-pin");
  await userEvent.clear(field);
  await userEvent.type(field, `${pin}{Enter}`);
  return field;
}

/** A remembered token ID whose key answers `pin` with a typed rejection. */
const pinRejected = (pin: string, message: RegExp): Story => ({
  parameters: withDevice(),
  beforeEach: signedBefore(tokenSigner(YUBIKEY)),
  play: async (context) => {
    const card = await cardIs(context, "locked");
    const field = await submitPin(card, pin);
    await card.findAllByText(message, undefined, STAGE_TIMEOUT);
    await waitFor(() => expect(field).toHaveValue(""));
    await expect(field).toHaveAttribute("aria-invalid", "true");
  },
});

/** The Panel story's plugged-in keys, read on every request so a control change reaches the mocks. */
let pluggedIn: readonly DeviceKeyId[] = DEVICE_KEY_IDS;

const pluggedInTokens = (libraryPath: string) =>
  cardSoftwareTokensOf(pluggedIn, libraryPath);

type PanelArgs = ToolPanelStoryProps & { pluggedIn: DeviceKeyId[] };

export const Panel: StoryObj<PanelArgs> = {
  args: { pluggedIn: [...DEVICE_KEY_IDS] },
  argTypes: {
    pluggedIn: {
      name: "Plugged-in keys",
      description: `John Doe's keys on this device (desktop only: "This device"). The tool notices a change by itself while it waits for a key; with IDs listed, press "Check again". Nitrokey IDs need PIN ${PIN_OK}.`,
      options: DEVICE_KEY_IDS,
      control: {
        type: "check",
        labels: Object.fromEntries(
          DEVICE_KEY_IDS.map((id) => [id, DEVICE_KEYS[id].label]),
        ),
      },
    },
  },
  parameters: toolPanelServer(
    ...deviceHandlers({
      store: () => ({ json: storeListOf(pluggedIn) }),
      tokens: pluggedInTokens,
      pkcs11: (pin, libraryPath) =>
        pinReply(
          pin,
          pluggedInTokens(libraryPath).flatMap((t) => t.certificates),
          true,
        ),
      revision: () => pluggedIn.join("|"),
    }),
  ),
  render: ({ pluggedIn: keys, ...args }) => {
    pluggedIn = keys;
    return <ToolPanelStory {...args} />;
  },
};

export const NoFiles: Story = {
  args: { files: [] },
};

export const CertificateRequiredTooltip: Story = {
  play: openTooltip({ runButton: true }),
};

export const CertificateTooltip: Story = {
  play: openTooltip({ step: "Certificate" }),
};

export const Pkcs12Format: Story = {
  play: async (context) => {
    const panel = await choose(context, "PKCS12");
    await panel.findByRole("button", { name: "Choose PKCS12 File" });
  },
};

export const PfxFormat: Story = {
  play: async (context) => {
    const panel = await choose(context, "PFX");
    await panel.findByRole("button", { name: "Choose PFX File" });
  },
};

export const JksFormat: Story = {
  play: async (context) => {
    const panel = await choose(context, "JKS");
    await panel.findByRole("button", { name: "Choose JKS File" });
  },
};

export const JksUploaded: Story = {
  play: async (context) => {
    await choose(context, "JKS");
    const panel = await uploadToPanel(context, "valid-test.jks");
    await panel.findByLabelText(
      "Certificate Password",
      undefined,
      STAGE_TIMEOUT,
    );
  },
};

export const PemFormat: Story = {
  play: async (context) => {
    await pickPem(context);
  },
};

export const PemPrivateKeyUploaded: Story = {
  play: async (context) => {
    await uploadPemKey(context);
  },
};

export const PemUploaded: Story = {
  play: async (context) => {
    await uploadPemKey(context);
    const panel = await uploadToPanel(context, "valid-test-cert.pem", 1);
    await panel.findByLabelText(
      "Certificate Password",
      undefined,
      STAGE_TIMEOUT,
    );
  },
};

export const Pkcs12Uploaded: Story = {
  play: async (context) => {
    const panel = await uploadP12(context);
    await userEvent.type(panel.getByLabelText("Certificate Password"), "pass");
  },
};

export const SignatureAppearanceTooltip: Story = {
  play: openTooltip({ step: "Signature appearance" }, { after: uploadP12 }),
};

export const VisibleSignature: Story = {
  play: async (context) => {
    await showVisibleSignature(context);
  },
};

export const CertificateStepToggles: Story = {
  play: async (context) => {
    const panel = await showVisibleSignature(context);
    await waitFor(() =>
      expect(panel.queryByLabelText("Certificate Password")).toBeNull(),
    );
    await (
      await openStep(context, "Certificate")
    ).findByLabelText("Certificate Password", undefined, STAGE_TIMEOUT);
    await clickStepHeader(panel, "Certificate");
    await waitFor(() =>
      expect(panel.queryByLabelText("Certificate Password")).toBeNull(),
    );
  },
};

/** Clicks an open step's header row; its title alone opens the step's tooltip. */
async function clickStepHeader(panel: PanelQueries, title: string) {
  const header = panel
    .getByText(title, { exact: true })
    .closest('[style*="cursor: pointer"]');
  if (!header) throw new Error(`The ${title} step has no clickable header`);
  await userEvent.click(header);
}

export const OpenStepsCollapse: Story = {
  play: async (context) => {
    const panel = await showVisibleName(context);
    for (const [step, role, name] of [
      ["Signature appearance", "checkbox", "Show signature on page"],
      ["Signature placement", "textbox", "Signature page"],
    ] as const) {
      const visible = () => panel.queryByRole(role, { name });
      await waitFor(() => expect(visible()).not.toBeNull(), STAGE_TIMEOUT);
      await clickStepHeader(panel, step);
      await waitFor(() => expect(visible()).toBeNull());
      await clickStepHeader(panel, step);
      await waitFor(() => expect(visible()).not.toBeNull());
    }
  },
};

export const VisibleSignatureDetails: Story = {
  play: async (context) => {
    const panel = await showVisibleSignature(context);
    await userEvent.click(panel.getByRole("button", { name: "More options" }));
    for (const [detail, value] of [
      ["Reason", "Approval"],
      ["Location", "London"],
      ["Signer name", "Jane Signer"],
    ]) {
      const field = await panel.findByRole("textbox", { name: detail });
      await expect(field).not.toHaveAttribute("placeholder");
      await userEvent.type(field, value);
    }
    const logo = panel.getByRole("checkbox", { name: "Logo behind signature" });
    await userEvent.click(logo);
    await waitFor(() => expect(logo).not.toBeChecked());
    await expect(panel.getByRole("textbox", { name: "Reason" })).toHaveValue(
      "Approval",
    );
    await userEvent.click(
      panel.getByRole("checkbox", { name: "Add your signature" }),
    );
    await expect(
      panel.getByRole("textbox", { name: "Signer name" }),
    ).toHaveValue("Jane Signer");
  },
};

export const InfoUsesAppTooltip: Story = {
  play: async (context) => {
    const panel = await showVisibleSignature(context);
    await userEvent.click(panel.getByRole("button", { name: "More options" }));
    await userEvent.hover(
      panel.getByRole("button", { name: "About Certificate details" }),
    );
    const document = context.canvasElement.ownerDocument;
    await waitFor(
      () => expect(document.querySelector('[role="tooltip"]')).toBeVisible(),
      STAGE_TIMEOUT,
    );
    await expect(document.querySelector(".mantine-Tooltip-tooltip")).toBeNull();
  },
};

export const SignatureChoices: Story = {
  play: async (context) => {
    const panel = await showVisibleSignature(context);
    const include = panel.getByRole("checkbox", {
      name: "Add your signature",
    });
    await expect(include).toBeChecked();
    const yourName = panel.getByRole("button", { name: "Your name" });
    await expect(yourName).toHaveAttribute("aria-pressed", "false");
    await expect(
      panel.getByRole("button", { name: "Sign PDF" }),
    ).toBeDisabled();
    await expect(
      panel.queryByRole("textbox", { name: "Signature page" }),
    ).toBeNull();
    await panel.findByRole("button", { name: "New signature" });

    await userEvent.click(yourName);
    await expect(yourName).toHaveAttribute("aria-pressed", "true");
    await panel.findByRole("textbox", { name: "Signature page" });
    await expect(panel.getByText("More options")).toBeVisible();
    await waitFor(() =>
      expect(panel.getByRole("button", { name: "Sign PDF" })).toBeEnabled(),
    );

    await userEvent.click(include);
    await waitFor(() =>
      expect(panel.queryByRole("button", { name: "Your name" })).toBeNull(),
    );
  },
};

export const SignIntoField: Story = {
  args: { files: ["signature-visible-empty-field.pdf"] },
  play: async (context) => {
    const panel = await showVisibleName(context);
    await panel.findByRole("radio", { name: "Signature field" }, STAGE_TIMEOUT);
    await waitFor(() =>
      expect(
        panel.getByRole("radio", { name: "Signature field" }),
      ).toBeChecked(),
    );
  },
};

export const CustomPosition: Story = {
  args: { files: ["signature-visible-empty-field.pdf"] },
  play: async (context) => {
    const panel = await showVisibleName(context);
    await userEvent.click(
      await panel.findByRole(
        "radio",
        { name: "Custom position" },
        STAGE_TIMEOUT,
      ),
    );
    await panel.findByRole("button", { name: "Re-place the signature" });
    const page = panel.getByRole("textbox", { name: "Signature page" });
    await expect(page).toHaveValue("1");
    await expect(page).toHaveAccessibleDescription(
      "The page the signature is on. Change it to move the signature to that page.",
    );
    await userEvent.type(page, "9"); // 19, on a 4-page file
    await waitFor(() => expect(page).toHaveValue("4"));
  },
};

export const UntouchedBoxLeftToServer: Story = {
  args: { files: ["signature-visible-empty-field.pdf"] },
  parameters: recordsSignRequests,
  play: async (context) => {
    signRequests.length = 0;
    const panel = await showVisibleName(context);
    await userEvent.click(
      await panel.findByRole(
        "radio",
        { name: "Custom position" },
        STAGE_TIMEOUT,
      ),
    );
    await panel.findByRole("button", { name: "Re-place the signature" });
    await runToResults(context);
    await waitFor(() => expect(signRequests).toHaveLength(1));
    const request = signRequests[0];
    await expect(request.get("showSignature")).toBe("true");
    await expect(request.get("pageNumber")).toBe("1");
    for (const key of ["x", "y", "width", "height"]) {
      await expect(request.has(key)).toBe(false);
    }
  },
};

export const Signed: Story = {
  parameters: signsSample,
  play: sign,
};

export const UndoTooltip: Story = {
  parameters: signsSample,
  play: openTooltip({ info: "Undo" }, { after: sign }),
};

export const ServerCertificateSource: Story = {
  parameters: toolPanelServer(serverCertificateOnly),
  play: async (context) => {
    const panel = await panelOf(context);
    await panel.findByRole("radio", { name: "Server" }, STAGE_TIMEOUT);
    await expect(
      panel.queryByRole("radio", { name: "This device" }),
    ).toBeNull();
  },
};

export const ServerCertificate: Story = {
  parameters: toolPanelServer(serverCertificateOnly),
  play: async (context) => {
    const panel = await choose(context, "Server");
    await waitFor(() =>
      expect(panel.queryByRole("radio", { name: "PKCS12" })).toBeNull(),
    );
    await panel.findByRole(
      "checkbox",
      { name: "Show signature on page" },
      STAGE_TIMEOUT,
    );
  },
};

export const CertificateSources: Story = {
  parameters: withDevice(),
  play: async (context) => {
    const panel = await panelOf(context);
    await panel.findByRole("radio", { name: "This device" }, STAGE_TIMEOUT);
  },
};

export const CertificateSourceTooltip: Story = {
  parameters: withDevice(),
  play: openTooltip({ step: "Certificate source" }),
};

export const DeviceChecking: Story = {
  parameters: withDevice({ capabilities: "hang" }),
  play: async (context) => {
    await chooseDevice(context);
    const step = await phaseIs(context, "checking");
    await expect(step.getByTestId("signer-checking")).toHaveAttribute(
      "aria-busy",
      "true",
    );
  },
};

export const YourIds: Story = {
  parameters: withDevice(),
  play: async (context) => {
    await yourIds(context);
  },
};

export const YourIdsListedLast: Story = {
  parameters: withDevice(),
  play: async (context) => {
    const step = await yourIds(context);
    await step.findByText("Device certificate");
    await step.findByText(new RegExp(OLD_CORP.issuer));
    await expect(
      step.queryByRole("button", { name: new RegExp(OLD_CORP.issuer) }),
    ).toBeNull();
  },
};

export const IdChosenFirstUse: Story = {
  parameters: withDevice(),
  play: async (context) => {
    const step = await yourIds(context);
    await userEvent.click(await idIssuedBy(step, YUBIKEY.issuer));
    await cardIs(context, "ready");
    await step.findByTestId("signer-first-use");
  },
};

export const ExpiringSoonChosen: Story = {
  parameters: withDevice(),
  play: async (context) => {
    const step = await yourIds(context);
    await userEvent.click(await idIssuedBy(step, GOV_ID.issuer));
    const card = await cardIs(context, "ready");
    await card.findByText("20 days left");
  },
};

export const SearchManyIds: Story = {
  parameters: withDevice({
    store: () => ({
      json: storeList("next", [
        ...CERTS,
        ...Array.from({ length: 6 }, (_, i) => ({
          ...ENTRA,
          alias: `Team signer ${i + 1}`,
          cn: `Team signer ${i + 1}`,
          issuer: "Team Signing CA",
          serial: `${i}abcabcabcabc${i}`,
        })),
      ]),
    }),
  }),
  play: async (context) => {
    const step = await yourIds(context);
    await userEvent.type(
      step.getByRole("textbox", { name: "Search your IDs" }),
      "Team signer 3",
    );
    await waitFor(() =>
      expect(step.getAllByTestId("signer-option")).toHaveLength(1),
    );
  },
};

export const WaitingForKey: Story = {
  parameters: withDevice({ store: () => ({ json: [] }) }),
  play: async (context) => {
    await chooseDevice(context);
    const step = await phaseIs(context, "waiting");
    await step.findByText("Insert your security key or smart card");
  },
};

export const AllExpired: Story = {
  parameters: withDevice({
    store: () => ({ json: storeList("next", [OLD_CORP]) }),
  }),
  play: async (context) => {
    const step = await chooseDevice(context);
    await step.findByText(
      "None of your IDs can still sign.",
      undefined,
      STAGE_TIMEOUT,
    );
  },
};

export const ReturningChecking: Story = {
  parameters: withDevice({ store: () => "hang" }),
  beforeEach: signedBefore(remembered(YUBIKEY, "WINDOWS_STORE")),
  play: async (context) => {
    await cardIs(context, "checking");
  },
};

export const ReturningReady: Story = {
  parameters: withDevice(),
  beforeEach: signedBefore(remembered(YUBIKEY, "WINDOWS_STORE")),
  play: async (context) => {
    await cardIs(context, "ready");
  },
};

export const ReturningUnplugged: Story = {
  parameters: withDevice({
    store: () => ({
      json: [
        toInfo(YUBIKEY, "WINDOWS_STORE", { withDevice: true, present: false }),
        ...storeList("next", [ENTRA, GUID]),
      ],
    }),
  }),
  beforeEach: signedBefore(remembered(YUBIKEY, "WINDOWS_STORE")),
  play: async (context) => {
    const card = await cardIs(context, "absent");
    await card.findByText("Insert your YubiKey 5 NFC");
  },
};

const keyInsertion = { inserted: false };

/** The remembered key is plugged in while the card waits: it turns ready by itself. */
export const KeyPluggedIn: Story = {
  parameters: withDevice({
    store: () => ({
      json: storeList("next", keyInsertion.inserted ? CERTS : [ENTRA, GUID]),
    }),
    revision: () => (keyInsertion.inserted ? "r2" : "r1"),
  }),
  beforeEach: () => {
    keyInsertion.inserted = false;
    signedBefore(remembered(YUBIKEY, "WINDOWS_STORE"))();
  },
  play: async (context) => {
    await cardIs(context, "absent");
    keyInsertion.inserted = true;
    await cardIs(context, "ready");
  },
};

export const RememberedExpired: Story = {
  parameters: withDevice(),
  beforeEach: signedBefore(remembered(OLD_CORP, "WINDOWS_STORE")),
  play: async (context) => {
    await cardIs(context, "expired");
    const step = within(await signerStep(context));
    await step.findByTestId("signer-picker");
  },
};

export const ChangeAndForget: Story = {
  parameters: withDevice(),
  beforeEach: signedBefore(remembered(YUBIKEY, "WINDOWS_STORE")),
  play: async (context) => {
    const card = await cardIs(context, "ready");
    await userEvent.click(card.getByTestId("signer-change"));
    const step = within(await signerStep(context));
    await step.findByRole("button", { name: "Forget this ID" });
  },
};

export const SignedWithDevice: Story = {
  parameters: withDevice(
    {},
    fixtureResponse("/api/v1/security/cert-sign", "signed-sample.pdf"),
  ),
  play: async (context) => {
    const step = await yourIds(context);
    await userEvent.click(await idIssuedBy(step, YUBIKEY.issuer));
    await cardIs(context, "ready");
    await runToResults(context);
    await expect(loadRecentSigners()[0]).toMatchObject({
      alias: YUBIKEY.alias,
      source: "WINDOWS_STORE",
    });
  },
};

export const CardSoftwareIds: Story = {
  parameters: withDevice({ tokens: nitroTokens }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await idIssuedBy(step, NITRO_A.issuer);
    await step.findByText(/^Using OpenSC/);
  },
};

export const CardSoftwareChange: Story = {
  parameters: withDevice({ tokens: nitroTokens }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await userEvent.click(
      await step.findByTestId("signer-driver-change", undefined, STAGE_TIMEOUT),
    );
    await step.findByTestId("signer-advanced");
  },
};

export const NoCardSoftware: Story = {
  parameters: withDevice({
    capabilities: { json: { ...WINDOWS_CAPS, detectedLibraries: [] } },
  }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await step.findByTestId("signer-no-software", undefined, STAGE_TIMEOUT);
  },
};

export const LocateCardSoftware: Story = {
  parameters: withDevice({
    capabilities: { json: { ...WINDOWS_CAPS, detectedLibraries: [] } },
  }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await userEvent.click(
      await step.findByTestId("signer-locate", undefined, STAGE_TIMEOUT),
    );
    await waitFor(() =>
      expect(step.getByTestId("signer-driver-path")).toHaveFocus(),
    );
  },
};

export const TokenLocked: Story = {
  parameters: withDevice({ tokens: nitroTokens }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await userEvent.click(await idIssuedBy(step, NITRO_A.issuer));
    const card = await cardIs(context, "locked");
    await waitFor(() => expect(card.getByTestId("signer-pin")).toHaveFocus());
    await card.findByLabelText("PIN for Nitrokey HSM 2");
  },
};

export const TokenIdsAfterPin: Story = {
  parameters: withDevice({ tokens: privateIdTokens }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await step.findAllByTestId("signer-locked-token", undefined, STAGE_TIMEOUT);
  },
};

export const WrongPin = pinRejected("000000", /Too many tries lock the key/);
export const PinCountLow = pinRejected("111111", /Few tries left/);
export const PinFinalTry = pinRejected("222222", /One more locks the key/);
export const KeyLocked = pinRejected("333333", /This key is locked/);

export const PinPadReader: Story = {
  parameters: withDevice({
    tokens: () => [
      tokenOf("Gov ID card", [GOV_ID], {
        protectedAuthPath: true,
        certificates: tokenCerts("next", [GOV_ID]).map((cert) => ({
          ...cert,
          device: {
            kind: "smart-card",
            label: "Cherry ST-2100 PIN pad",
            present: true,
          },
        })),
      }),
    ],
  }),
  beforeEach: signedBefore(tokenSigner(GOV_ID)),
  play: async (context) => {
    const card = await cardIs(context, "ready");
    await card.findByText("Enter the PIN on your card reader");
    await expect(card.queryByTestId("signer-pin")).toBeNull();
  },
};

/** A PIN-pad reader whose IDs stay private until login: the picker unlocks it from the reader. */
export const PinPadReaderInPicker: Story = {
  parameters: withDevice({
    tokens: () => [
      tokenOf("Gov ID card", [], {
        protectedAuthPath: true,
      }),
    ],
    pkcs11: (pin) =>
      pin === null
        ? { json: tokenCerts("next", [GOV_ID]) }
        : { status: 400, json: { detail: "A PIN-pad reader takes no PIN" } },
  }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    // The picker opens the first card software's row, here the PIN-pad reader's.
    await step.findByText(
      "Enter the PIN on your card reader",
      undefined,
      STAGE_TIMEOUT,
    );
    await expect(step.queryByTestId("signer-pin")).toBeNull();
    await userEvent.click(step.getByRole("button", { name: "Unlock" }));
    await idIssuedBy(step, GOV_ID.issuer);
  },
};

/** One module, two tokens with private IDs: each gets a row, and unlocking one logs into its slot. */
export const TwoTokensOneModule: Story = {
  parameters: withDevice({
    tokens: (libraryPath) =>
      libraryPath === OPENSC.path
        ? [
            tokenOf("Gov ID card", [], { slot: 3, protectedAuthPath: true }),
            tokenOf("Nitrokey HSM 2", [], { slot: 7 }),
          ]
        : [],
    pkcs11: (pin, _libraryPath, slot) =>
      slot === 3 && pin === null
        ? { json: tokenCerts("next", [GOV_ID]) }
        : { status: 400, json: { detail: "Wrong slot or PIN" } },
  }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await userEvent.click(
      await step.findByRole("button", { name: /Gov ID card/ }, STAGE_TIMEOUT),
    );
    await step.findByText(
      "Enter the PIN on your card reader",
      undefined,
      STAGE_TIMEOUT,
    );
    await step.findByRole("button", { name: /Nitrokey HSM 2/ });
    await userEvent.click(step.getByRole("button", { name: "Unlock" }));
    await idIssuedBy(step, GOV_ID.issuer);
    // The other token keeps its row: only the unlocked token's IDs replaced it.
    await step.findByRole("button", { name: /Nitrokey HSM 2/ }, STAGE_TIMEOUT);
  },
};

export const TokenReadError: Story = {
  parameters: withDevice({
    pkcs11: () => ({ status: 400, json: { detail: NO_TOKEN } }),
  }),
  beforeEach: signedBefore(tokenSigner(YUBIKEY)),
  play: async (context) => {
    const card = await cardIs(context, "locked");
    await submitPin(card, PIN_OK);
    await card.findAllByText(
      /^Couldn't read your key/,
      undefined,
      STAGE_TIMEOUT,
    );
  },
};

export const CapabilitiesError: Story = {
  parameters: withDevice({ capabilities: { status: 500, json: {} } }),
  play: async (context) => {
    await chooseDevice(context);
    const step = await phaseIs(context, "capsFailed");
    await step.findByRole("button", { name: "Try again" });
  },
};

export const StoreReadError: Story = {
  parameters: withDevice({
    store: () => ({
      status: 500,
      json: { detail: "Access to the Windows certificate store was denied." },
    }),
  }),
  play: async (context) => {
    await chooseDevice(context);
    const step = await phaseIs(context, "readError");
    await expect(step.queryByText(/was denied/)).toBeNull();
  },
};

/** A remembered ID whose store cannot be read: card software stays reachable, with the error kept. */
export const StoreReadErrorReturning: Story = {
  parameters: withDevice({
    store: () => ({ status: 500, json: { detail: "Store unavailable" } }),
  }),
  beforeEach: signedBefore(remembered(YUBIKEY, "WINDOWS_STORE")),
  play: async (context) => {
    const step = await phaseIs(context, "readError");
    await userEvent.click(
      await step.findByTestId(
        "signer-key-not-listed",
        undefined,
        STAGE_TIMEOUT,
      ),
    );
    const picker = await phaseIs(context, "picker");
    await picker.findByTestId("signer-picker", undefined, STAGE_TIMEOUT);
    await picker.findByText("Couldn't read your IDs.");
  },
};

export const MacKeychain: Story = {
  parameters: withDevice({ capabilities: { json: MAC_CAPS } }),
  play: async (context) => {
    const step = await yourIds(context);
    await step.findByText(/^Using OpenSC/);
  },
};

/** Card software only, and one ID on the key that can sign: it is chosen and asks for the PIN. */
export const MacCardSoftwareOnly: Story = {
  parameters: withDevice({ capabilities: { json: MAC_TOKEN_ONLY_CAPS } }),
  play: async (context) => {
    await chooseDevice(context);
    const card = await cardIs(context, "locked");
    await card.findByLabelText("PIN for YubiKey 5 NFC");
  },
};

export const OlderBackendIds: Story = {
  parameters: withDevice({ backend: "today" }),
  play: async (context) => {
    await yourIds(context);
  },
};

export const OlderBackendReturningUnplugged: Story = {
  parameters: withDevice({
    backend: "today",
    store: () => ({ json: storeList("today", [ENTRA, GUID]) }),
  }),
  beforeEach: signedBefore(withoutDevice(remembered(YUBIKEY, "WINDOWS_STORE"))),
  play: async (context) => {
    const card = await cardIs(context, "absent");
    await card.findByText("Insert your security key");
  },
};

export const OlderBackendLockedTokens: Story = {
  parameters: withDevice({ backend: "today" }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await step.findAllByTestId("signer-locked-token", undefined, STAGE_TIMEOUT);
    await waitFor(() => expect(step.getByTestId("signer-pin")).toHaveFocus());
  },
};

export const OlderBackendWrongPin: Story = {
  parameters: withDevice({ backend: "today" }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await submitPin(
      within(
        await step.findByTestId("signer-picker", undefined, STAGE_TIMEOUT),
      ),
      "000000",
    );
    await step.findAllByText(
      /Too many tries lock the key/,
      undefined,
      STAGE_TIMEOUT,
    );
    await expect(step.queryByText(/token rejected/)).toBeNull();
  },
};

export const OlderBackendTokenUnlocked: Story = {
  parameters: withDevice({
    backend: "today",
    pkcs11: (pin) =>
      pinReply(pin, tokenCerts("today", [NITRO_A, NITRO_B]), false),
  }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await submitPin(step, PIN_OK);
    await idIssuedBy(step, NITRO_A.issuer);
  },
};

export const OlderBackendAlreadyListed: Story = {
  parameters: withDevice({ backend: "today" }),
  play: async (context) => {
    const step = await showCardSoftware(context);
    await submitPin(step, PIN_OK);
    await step.findByText("Already listed above", undefined, STAGE_TIMEOUT);
  },
};

export const OlderBackendMacCardSoftwareOnly: Story = {
  parameters: withDevice({
    backend: "today",
    capabilities: { json: MAC_TOKEN_ONLY_CAPS },
  }),
  play: async (context) => {
    const step = await chooseDevice(context);
    await step.findByTestId("signer-locked-token", undefined, STAGE_TIMEOUT);
  },
};

export const OlderBackendReturningToken: Story = {
  parameters: withDevice({ backend: "today" }),
  beforeEach: signedBefore(withoutDevice(tokenSigner(YUBIKEY))),
  play: async (context) => {
    const card = await cardIs(context, "locked");
    await waitFor(() => expect(card.getByTestId("signer-pin")).toHaveFocus());
  },
};
