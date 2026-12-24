// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import CompanySsoSection from "@editor/components/shared/config/configSections/CompanySsoSection";
import type { CompanySsoSettings } from "@editor/services/companySso";

const { request, signInWithSSO, useAuth } = vi.hoisted(() => ({
  useAuth: vi.fn(),
  request: vi.fn(),
  signInWithSSO: vi.fn(),
}));
vi.mock("@editor/auth/UseSession", () => ({ useAuth }));
vi.mock("@editor/services/companySso", () => ({
  companySsoRequest: request,
  companyAuth: { auth: { signInWithSSO } },
  companySsoError: (error: Error) => error.message,
}));
vi.mock("@editor/contexts/SaaSTeamContext", () => ({
  useSaaSTeam: () => ({ refreshTeams: vi.fn() }),
}));
vi.mock("@editor/auth/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "leader" } },
      }),
    },
  },
}));
vi.mock("@editor/hooks/useTranslation", () => ({
  useTranslation: () => ({
    t: (
      _key: string,
      fallback: string,
      values?: Record<string, string | number>,
    ) =>
      fallback.replace(/\{\{(\w+)\}\}/g, (_match, key) =>
        String(values?.[key] ?? key),
      ),
  }),
}));

beforeEach(() => {
  useAuth.mockReturnValue({ session: { user: { id: "owner" } } });
  request.mockReset();
  signInWithSSO.mockReset();
  sessionStorage.clear();
});

function settings(
  overrides: Partial<CompanySsoSettings> = {},
): CompanySsoSettings {
  return {
    available: true,
    eligible: true,
    connectionId: "company-1",
    providerEntityId: "urn:example:company",
    active: false,
    tested: true,
    required: false,
    canChangePolicy: false,
    revision: 3,
    testedEmail: "owner@example.com",
    connectedUserCount: 0,
    entityId: "https://example.com/saml/metadata",
    acsUrl: "https://example.com/saml/acs",
    ...overrides,
  };
}

function renderSettings(overrides: Partial<CompanySsoSettings> = {}) {
  request.mockResolvedValue(settings(overrides));
  return render(
    <MantineProvider>
      <CompanySsoSection />
    </MantineProvider>,
  );
}

it("SAML-01 shows the saved issuer and replacement control on a fresh settings read", async () => {
  renderSettings();
  expect(
    await screen.findByRole("button", { name: "Test again" }),
  ).toBeEnabled();
  expect(screen.queryByText("Saved")).toBeNull();
  expect(screen.getByText("urn:example:company")).toBeVisible();
  expect(screen.getByRole("button", { name: "Replace XML" })).toBeEnabled();
  expect(screen.queryByText("Choose an XML file")).toBeNull();
  expect(screen.queryByText("Save SAML connection")).toBeNull();
});

it.each([
  [
    "Connect a SAML 2.0 identity provider. Your team's sign-in stays the same until you require SSO.",
    "1. Configure your identity provider",
  ],
  [
    "Testing won’t link your account. To test a different work account, sign out of your identity provider first, then select Test again.",
    "2. Test your connection",
  ],
  [
    "Enabling SSO links the work account you tested. Next time, you can sign in with SSO or keep using your current sign-in method.",
    "3. Enable SSO",
  ],
])("SAML-01 explains setup on keyboard focus: %s", async (help, heading) => {
  renderSettings({ tested: false });
  const title = await screen.findByRole("heading", { name: heading });
  const button = within(title.parentElement as HTMLElement).getByRole(
    "button",
    { name: "common.moreInformationAbout" },
  );
  expect(screen.queryByText(help)).toBeNull();
  fireEvent.focus(button);
  expect(await screen.findByRole("dialog", { hidden: true })).toHaveTextContent(
    help,
  );
});

it("shows the Entra name in the confirmation and keeps the full issuer available", async () => {
  const issuer =
    "https://sts.windows.net/00000000-0000-4000-8000-000000000001/";
  renderSettings({ providerEntityId: issuer });
  expect(await screen.findByText(issuer)).toBeVisible();
  expect(
    screen.getByRole("checkbox", { name: /Microsoft Entra ID/ }),
  ).not.toBeChecked();
});

it("SAML-01 enables the tested revision only after confirming the provider", async () => {
  renderSettings();
  expect(await screen.findByText("Team leader verified")).toBeVisible();
  expect(
    screen.queryByText("Your Stirling account is linked to SSO"),
  ).toBeNull();
  const enable = screen.getByRole("button", { name: "Enable company SSO" });
  expect(enable).toBeDisabled();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /urn:example:company/ }),
  );
  expect(enable).toBeEnabled();
  request
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue(
      settings({ active: true, revision: 4, connectedUserCount: 2 }),
    );
  fireEvent.click(enable);
  expect(await screen.findByLabelText("Company sign-in link")).toBeVisible();
  expect(screen.getByText("2 accounts connected")).toBeVisible();
  expect(screen.queryByText(/leaver|directory sync/i)).toBeNull();
  expect(
    screen.queryByRole("button", { name: /Contact Stirling support/ }),
  ).toBeNull();
  expect(request).toHaveBeenNthCalledWith(2, "activate", "leader", {
    connectionId: "company-1",
    revision: 3,
    confirmed: true,
  });
  const policy = screen.getByRole("switch", { name: "Require company SSO" });
  expect(policy).toBeDisabled();
  expect(policy).not.toBeChecked();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it.each([
  [
    [],
    "Ask your Stirling contact to add a domain",
    "send your Stirling contact the link",
  ],
  [
    ["example.com", "example.org"],
    "example.com, example.org",
    "example.com, example.org",
  ],
] as const)(
  "SAML-03 explains email discovery for %s",
  async (domains, status, hint) => {
    renderSettings({ active: true, discoveryDomains: [...domains] });
    expect(await screen.findByText("Work email sign-in")).toBeVisible();
    expect(screen.getByText(status)).toBeVisible();
    fireEvent.focus(
      await screen.findByRole("button", { name: "About Company sign-in link" }),
    );
    expect(
      await screen.findByRole("dialog", { hidden: true }),
    ).toHaveTextContent(hint);
  },
);

it("SAML-04 explains the policy without sign-in instructions on the info icon", async () => {
  renderSettings({ active: true });
  fireEvent.focus(
    await screen.findByRole("button", { name: "About Require company SSO" }),
  );
  expect(await screen.findByRole("dialog", { hidden: true })).toHaveTextContent(
    "Everyone must use company SSO to sign in to Stirling. API keys and MCP connections keep working.",
  );
});

it.each([
  [
    {},
    "You signed in without SSO. Use the company sign-in link above to change this setting.",
  ],
  [{ eligible: false }, "Renew Enterprise access to change this setting."],
  [
    { available: false, eligible: false },
    "Company SSO is temporarily unavailable.",
  ],
] as const)(
  "SAML-04 explains why the switch is disabled: %s",
  async (state, help) => {
    renderSettings({ active: true, ...state });
    const target = await screen.findByRole("group", {
      name: "Require company SSO",
    });
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(target).toHaveAttribute("tabindex", "0");
    fireEvent.focus(target);
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent(help);
    expect(target).toHaveAttribute("aria-describedby", tip.id);
    fireEvent.keyDown(target, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(screen.getByRole("switch"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(help);
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  "SAML-04 confirms policy changes in both directions (required=%s)",
  async (required) => {
    renderSettings({ active: true, canChangePolicy: true, required });
    const control = await screen.findByRole("switch", {
      name: "Require company SSO",
    });
    expect(control).toBeEnabled();
    expect(
      screen.queryByRole("group", { name: "Require company SSO" }),
    ).toBeNull();
    fireEvent.click(control);
    expect(screen.getByRole("dialog")).toHaveTextContent(
      required
        ? /previous sign-in methods again/
        : /API keys and MCP connections keep working/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(control).toHaveProperty("checked", required);
    fireEvent.click(control);
    request.mockResolvedValueOnce(undefined).mockResolvedValue(
      settings({
        active: true,
        required: !required,
        canChangePolicy: true,
        revision: 4,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: required ? "Make SSO optional" : "Require company SSO",
      }),
    );
    await waitFor(() => expect(control).toHaveProperty("checked", !required));
    expect(request).toHaveBeenNthCalledWith(
      2,
      required ? "optional" : "require",
      "leader",
      { connectionId: "company-1", revision: 3, confirmed: true },
    );
    expect(screen.queryByText(/optional for this team/)).toBeNull();
  },
);

it("SAML-08 keeps provider instructions optional and specific to the chosen guide", async () => {
  renderSettings({ connectionId: null, tested: false });
  const guide = await screen.findByRole("button", { name: "Setup guide" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(guide);
  const modal = within(screen.getByRole("dialog", { name: "Setup guide" }));
  expect(modal.getByText(/Basic SAML Configuration/)).toBeVisible();
  expect(modal.getByLabelText("Identifier (Entity ID)")).toHaveValue(
    settings().entityId,
  );
  expect(modal.getByLabelText("Reply URL (ACS)")).toHaveValue(
    settings().acsUrl,
  );
  const next = () =>
    fireEvent.click(modal.getByRole("button", { name: "Next" }));
  next();
  expect(modal.getByText(/user.objectid/)).toHaveTextContent("Persistent");
  expect(modal.getByText(/user.mail/)).toBeVisible();
  fireEvent.click(modal.getByLabelText("Other SAML"));
  expect(modal.getByText(/Sign the assertion/)).toHaveTextContent(
    "persistent NameID",
  );
  expect(modal.queryByText(/user.mail/)).toBeNull();
  next();
  expect(modal.getByText(/Export the identity provider/)).toBeVisible();
  fireEvent.click(modal.getByRole("button", { name: "Back" }));
  expect(modal.getByText(/persistent NameID/)).toBeVisible();
  next();
  next();
  for (const provider of ["Other SAML", "Microsoft Entra ID"]) {
    fireEvent.click(modal.getByLabelText(provider));
    expect(modal.getByText("How employees sign in")).toBeVisible();
    expect(
      modal.getByText(
        /company sign-in link with assigned employees right away/,
      ),
    ).toBeVisible();
    expect(
      modal.getByText(/Send your Stirling contact the link/),
    ).toHaveTextContent("Continue with company SSO");
  }
  fireEvent.click(modal.getByLabelText("Other SAML"));
  fireEvent.click(modal.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(guide);
  expect(screen.getByText(/Create a SAML 2.0 application/)).toBeVisible();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  ["Identifier (Entity ID)", "Identifier or Audience"],
  ["Reply URL (ACS)", "signed sign-in response"],
  ["Federation Metadata XML", "public signing certificate"],
])(
  "SAML-08 explains %s on focus without changing the field label",
  async (label, guidance) => {
    renderSettings();
    expect(await screen.findByLabelText(label)).toBeVisible();
    const button = screen.getByRole("button", { name: "About " + label });
    fireEvent.focus(button);
    expect(
      await screen.findByRole("dialog", { hidden: true }),
    ).toHaveTextContent(guidance);
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(button, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { hidden: true })).toBeNull(),
    );
  },
);

it("SAML-08 retries a failed settings read without sending the leader to sign in", async () => {
  request.mockRejectedValueOnce(new Error("Could not load settings"));
  renderSettings();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load settings",
  );
  expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByLabelText("Identifier (Entity ID)");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it("SAML-01 launches SAML with the current team leader session directly from Settings", async () => {
  renderSettings({ tested: false });
  const test = await screen.findByRole("button", {
    name: "Test connection",
  });
  expect(
    screen.queryByText("Your Stirling account is linked to SSO"),
  ).toBeNull();
  request.mockResolvedValueOnce({
    attempt: "test-attempt",
    providerId: "provider-1",
  });
  signInWithSSO.mockResolvedValueOnce({
    data: null,
    error: new Error("Provider unavailable"),
  });
  fireEvent.click(test);
  await waitFor(() => expect(signInWithSSO).toHaveBeenCalledOnce());
  expect(request).toHaveBeenLastCalledWith("start", "leader", {
    connectionId: "company-1",
  });
  const { providerId, options } = signInWithSSO.mock.calls[0][0];
  expect(providerId).toBe("provider-1");
  const url = new URL(options.redirectTo);
  expect(url.pathname).toBe("/company-sso");
  expect(url.searchParams.get("connection")).toBe("company-1");
  expect(url.searchParams.get("setup")).toBe("1");
  expect(url.searchParams.has("connect")).toBe(false);
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Provider unavailable",
  );
  expect(
    screen.getByRole("button", { name: "Enable company SSO" }),
  ).toBeDisabled();
});

it.each([true, false])(
  "SAML-08 reports email availability after a successful leader test (%s)",
  async (emailReceived) => {
    renderSettings({ testedEmail: emailReceived ? "owner@example.com" : null });
    expect(await screen.findByText("SAML sign-in verified")).toBeVisible();
    expect(screen.getByText("Team leader verified")).toBeVisible();
    if (emailReceived)
      expect(
        screen.getByText("Work account verified (owner@example.com)"),
      ).toBeVisible();
    else {
      expect(
        screen.queryByText("Work account verified (owner@example.com)"),
      ).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Check your provider's email claim",
      );
    }
  },
);

it.each(["focus", "identity"])(
  "SAML-04 refreshes a disabled policy after a change in %s",
  async (change) => {
    const view = renderSettings({ active: true });
    const policy = await screen.findByRole("switch");
    expect(policy).toBeDisabled();
    request.mockResolvedValue(
      settings({ active: true, canChangePolicy: true }),
    );
    if (change === "focus") fireEvent.focus(window);
    else {
      useAuth.mockReturnValue({ session: { user: { id: "saml-owner" } } });
      view.rerender(
        <MantineProvider>
          <CompanySsoSection />
        </MantineProvider>,
      );
    }
    await waitFor(() => expect(policy).toBeEnabled());
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it("SAML-08 rejects an empty metadata file before saving", async () => {
  const { container } = renderSettings({ connectionId: null, tested: false });
  const save = await screen.findByRole("button", {
    name: "Save SAML connection",
  });
  const input =
    container.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File([], "empty.xml", { type: "application/xml" })] },
  });
  expect(await screen.findByText(/file is empty/)).toBeVisible();
  expect(save).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  ["<sample/>", /Choose the federation metadata/],
  ['<EntityDescriptor entityID="other" />', /different Entity ID/],
])(
  "SAML-08 explains an invalid replacement without saving %s",
  async (xml, feedback) => {
    const { container } = renderSettings();
    await screen.findByRole("button", { name: "Replace XML" });
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([xml], "metadata.xml", { type: "application/xml" });
    file.text = async () => xml;
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(
      await screen.findByRole("button", { name: "Save SAML connection" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(feedback);
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it("SAML-01 saves the metadata using the leader session without a second login", async () => {
  const { container } = renderSettings({
    connectionId: null,
    tested: false,
  });
  const save = await screen.findByRole("button", {
    name: "Save SAML connection",
  });
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("Missing metadata file input");
  const xml =
    '<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="urn:example:new" />';
  const file = new File([xml], "metadata.xml");
  file.text = async () => xml;
  fireEvent.change(input, { target: { files: [file] } });
  request.mockResolvedValueOnce(undefined).mockResolvedValue(
    settings({
      tested: false,
      providerEntityId: "urn:example:new",
    }),
  );
  fireEvent.click(save);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("settings", "leader", {
      metadataXml: xml,
    }),
  );
  expect(await screen.findByText("urn:example:new")).toBeVisible();
  expect(screen.getByRole("button", { name: "Replace XML" })).toBeEnabled();
  expect(screen.queryByText("SAML sign-in verified")).toBeNull();
  expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
});

it("SAML-02 a draft without a current successful test cannot be confirmed", async () => {
  renderSettings({ tested: false });
  expect(
    await screen.findByRole("button", { name: "Test connection" }),
  ).toBeEnabled();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Enable company SSO" }),
  ).toBeDisabled();
});
it("SAML-01 explains oversized metadata and prevents testing or activating unsaved changes", async () => {
  const { container } = renderSettings();
  await screen.findByRole("button", { name: "Test again" });
  expect(screen.getByText("SAML sign-in verified")).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(
    screen.getByRole("button", { name: "Enable company SSO" }),
  ).toBeEnabled();
  const input = () =>
    container.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input(), {
    target: {
      files: [
        new File(["<EntityDescriptor />"], "metadata.xml", {
          type: "application/xml",
        }),
      ],
    },
  });
  expect(
    await screen.findByText(
      "Save this metadata before testing or requiring SSO.",
    ),
  ).toBeVisible();
  expect(screen.queryByText("SAML sign-in verified")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Save SAML connection" }),
  ).toBeEnabled();
  expect(screen.getByRole("button", { name: "Test again" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Enable company SSO" }),
  ).toBeDisabled();
  fireEvent.change(input(), {
    target: {
      files: [
        new File([new Uint8Array(131073)], "metadata.xml", {
          type: "application/xml",
        }),
      ],
    },
  });
  expect(
    await screen.findByText("Choose an XML file no larger than 128 KB."),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Save SAML connection" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Test again" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Enable company SSO" }),
  ).toBeDisabled();
  expect(screen.queryByText("urn:example:company")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Clear selected XML file" }),
  );
  expect(screen.getByText("urn:example:company")).toBeVisible();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByText("SAML sign-in verified")).toBeVisible();
  expect(screen.getByRole("button", { name: "Test again" })).toBeEnabled();
  expect(request).toHaveBeenCalledTimes(1);
});

it("SAML-01 copies the exact provider identifier and retains copying after expiry", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  const view = renderSettings();
  fireEvent.click(
    await screen.findByRole("button", { name: "Copy Identifier (Entity ID)" }),
  );
  expect(writeText).toHaveBeenCalledWith("https://example.com/saml/metadata");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Copy Identifier (Entity ID)" }),
    ).toHaveTextContent("Copied!"),
  );
  view.unmount();
  renderSettings({ active: true, eligible: false });
  const link = await screen.findByLabelText<HTMLInputElement>(
    "Company sign-in link",
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Copy Company sign-in link" }),
  );
  expect(writeText).toHaveBeenLastCalledWith(link.value);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Copy Company sign-in link" }),
    ).toHaveTextContent("Copied!"),
  );
});

it("hides draft setup and activation when Enterprise access ends", async () => {
  renderSettings({ eligible: false });
  expect(
    await screen.findByText(
      "Company SSO setup requires an active Enterprise plan.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Save SAML connection" }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Enable company SSO" }),
  ).toBeNull();
});

it("keeps the company link visible after expiry and explains the admission restriction", async () => {
  renderSettings({ eligible: false, active: true, required: true });
  const link = await screen.findByLabelText<HTMLInputElement>(
    "Company sign-in link",
  );
  expect(link.value).toContain("/company-sso?connection=company-1");
  expect(screen.getByRole("switch")).toBeChecked();
  expect(screen.getByRole("switch")).toBeDisabled();
  expect(
    screen.getByText(
      "Enterprise access has ended. Existing members can still use company SSO. New members can join after Enterprise access is renewed.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Enable company SSO" }),
  ).toBeNull();
});

it("does not describe an operator pause as expired Enterprise access", async () => {
  renderSettings({ available: false, eligible: false, active: true });
  expect(
    await screen.findByText(
      "Company SSO setup and sign-in are temporarily unavailable. Contact Stirling support.",
    ),
  ).toBeVisible();
  expect(screen.queryByText(/Enterprise access has ended/)).toBeNull();
});
