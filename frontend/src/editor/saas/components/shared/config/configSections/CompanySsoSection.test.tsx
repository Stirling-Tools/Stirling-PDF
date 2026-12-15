import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import CompanySsoSection from "@editor/components/shared/config/configSections/CompanySsoSection";
import type { CompanySsoSettings } from "@editor/services/companySso";

const { request, signInWithSSO } = vi.hoisted(() => ({
  request: vi.fn(),
  signInWithSSO: vi.fn(),
}));
vi.mock("@editor/services/companySso", () => ({
  companySsoRequest: request,
  companyAuth: { auth: { signInWithSSO } },
  companySsoError: (error: Error) => error.message,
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
    accountLinked: true,
    connectedUserIds: [4],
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
  "Connect a SAML 2.0 identity provider. Your team's sign-in stays the same until you require SSO.",
  "A successful test links your company sign-in to this Stirling account. You keep your role and can sign in as before until SSO is required. You can’t unlink the account in Settings.",
  "Everyone on this team will need SSO to sign in. Existing members link their Stirling account the first time they use SSO.",
])("SAML-01 explains setup on keyboard focus: %s", async (help) => {
  renderSettings({ accountLinked: false, tested: false });
  const button = await screen.findByRole("button", { name: help });
  expect(screen.queryByText(help)).toBeNull();
  fireEvent.focus(button);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(help);
});

it("SAML-01 shows the checks and activates only when the tested leader chooses to require SSO", async () => {
  renderSettings();
  expect(await screen.findByText("Team leader verified")).toBeVisible();
  expect(
    screen.getByText("Your Stirling account is linked to SSO"),
  ).toBeVisible();
  expect(screen.queryByText("Test passed")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  const activate = screen.getByRole("button", {
    name: "Require SSO for this team",
  });
  expect(activate).toBeEnabled();
  expect(request).toHaveBeenCalledTimes(1);
  request
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue(settings({ active: true }));
  fireEvent.click(activate);
  expect(await screen.findByLabelText("Company sign-in link")).toBeVisible();
  expect(request).toHaveBeenNthCalledWith(2, "activate", "leader", {});
  expect(request).toHaveBeenCalledTimes(3);
});

it("SAML-08 keeps provider instructions optional and specific to the chosen guide", async () => {
  renderSettings({ connectionId: null, tested: false, accountLinked: false });
  const guide = await screen.findByRole("button", { name: "Setup guide" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(guide).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText(/Basic SAML Configuration/)).toBeNull();
  fireEvent.click(guide);
  expect(screen.getByText(/Basic SAML Configuration/)).toBeVisible();
  expect(screen.getByText(/user.mail/)).toBeVisible();
  fireEvent.click(screen.getByLabelText("Other SAML"));
  expect(screen.getByText(/Sign the assertion/)).toBeVisible();
  expect(screen.queryByText(/Basic SAML Configuration/)).toBeNull();
  fireEvent.click(guide);
  expect(screen.queryByText(/Sign the assertion/)).toBeNull();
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
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent(guidance);
    expect(button).toHaveAttribute("aria-describedby", tip.id);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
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
  renderSettings({ tested: false, accountLinked: false });
  const test = await screen.findByRole("button", {
    name: "Test and link my account",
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
    screen.getByRole("button", { name: "Require SSO for this team" }),
  ).toBeDisabled();
});

it.each([true, false])(
  "SAML-08 reports email availability after a successful leader test (%s)",
  async (emailReceived) => {
    renderSettings({ emailReceived });
    expect(await screen.findByText("SAML sign-in verified")).toBeVisible();
    expect(screen.getByText("Team leader verified")).toBeVisible();
    if (emailReceived)
      expect(screen.getByText("Email address received")).toBeVisible();
    else {
      expect(screen.queryByText("Email address received")).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Check your provider's email claim",
      );
    }
  },
);

it("SAML-01 saves the metadata using the leader session without a second login", async () => {
  const { container } = renderSettings({
    connectionId: null,
    tested: false,
    accountLinked: false,
  });
  const save = await screen.findByRole("button", {
    name: "Save SAML connection",
  });
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("Missing metadata file input");
  const xml = "<EntityDescriptor />";
  const file = new File([xml], "metadata.xml");
  file.text = async () => xml;
  fireEvent.change(input, { target: { files: [file] } });
  request.mockResolvedValueOnce(undefined).mockResolvedValue(
    settings({
      tested: false,
      accountLinked: false,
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

it("SAML-02 preserves the leader's link when a new configuration needs testing", async () => {
  renderSettings({ tested: false, accountLinked: true });
  expect(
    await screen.findByText("Your Stirling account is linked to SSO"),
  ).toBeVisible();
  expect(screen.queryByText("SAML sign-in verified")).toBeNull();
  expect(screen.getByRole("button", { name: "Test again" })).toBeEnabled();
  const help =
    "Use the same work account. Testing again won’t change which account is linked.";
  fireEvent.focus(screen.getByRole("button", { name: help }));
  expect(await screen.findByRole("tooltip")).toHaveTextContent(help);
  expect(
    screen.getByRole("button", { name: "Require SSO for this team" }),
  ).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(1);
});

it("SAML-01 explains oversized metadata and prevents testing or activating unsaved changes", async () => {
  const { container } = renderSettings();
  await screen.findByRole("button", { name: "Test again" });
  expect(screen.getByText("SAML sign-in verified")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Require SSO for this team" }),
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
    screen.getByRole("button", { name: "Require SSO for this team" }),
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
    screen.getByRole("button", { name: "Require SSO for this team" }),
  ).toBeDisabled();
  expect(screen.queryByText("urn:example:company")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Clear selected XML file" }),
  );
  expect(screen.getByText("urn:example:company")).toBeVisible();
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
      "Company SSO setup requires an active Enterprise plan or trial.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Save SAML connection" }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Require SSO for this team" }),
  ).toBeNull();
});

it("keeps the company link visible after expiry and explains the admission restriction", async () => {
  renderSettings({ eligible: false, active: true });
  const link = await screen.findByLabelText<HTMLInputElement>(
    "Company sign-in link",
  );
  expect(link.value).toContain("/company-sso?connection=company-1");
  expect(
    screen.getByText("Company SSO is required for this team."),
  ).toBeVisible();
  expect(
    screen.getByText(
      "Enterprise access has ended. Existing members can still use company SSO. New members can join after Enterprise access is renewed.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Require SSO for this team" }),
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
