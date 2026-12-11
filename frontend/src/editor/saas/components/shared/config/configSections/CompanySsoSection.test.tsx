import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import CompanySsoSection from "@editor/components/shared/config/configSections/CompanySsoSection";
import type { CompanySsoSettings } from "@editor/services/companySso";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@editor/services/companySso", () => ({
  companySsoRequest: request,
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

beforeEach(() => request.mockReset());

function renderSettings(overrides: Partial<CompanySsoSettings> = {}) {
  request.mockResolvedValue({
    available: true,
    eligible: true,
    connectionId: "company-1",
    active: false,
    tested: true,
    connectedUserIds: [4],
    entityId: "https://example.com/saml/metadata",
    acsUrl: "https://example.com/saml/acs",
    ...overrides,
  } satisfies CompanySsoSettings);
  return render(
    <MantineProvider>
      <CompanySsoSection />
    </MantineProvider>,
  );
}

it("offers setup and testing to an entitled team", async () => {
  renderSettings();
  expect(
    await screen.findByRole("button", { name: "Test and connect my account" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Save SAML connection" }),
  ).toBeVisible();
});

it("SAML-01 keeps setup help available on keyboard focus and activation consequences visible", async () => {
  renderSettings();
  await screen.findByLabelText("Federation Metadata XML");
  const setupHelp =
    "Connect your company's identity provider with SAML 2.0. Microsoft Entra ID and other SAML providers are supported.";
  expect(screen.queryByText(setupHelp)).toBeNull();
  expect(
    screen.getByText(
      "Members will be asked to use company SSO. Existing members must connect their account once. New users assigned to your SAML app join as Members while Enterprise access is active.",
    ),
  ).toBeVisible();
  fireEvent.focus(screen.getByRole("button", { name: setupHelp }));
  expect(await screen.findByRole("tooltip")).toHaveTextContent(setupHelp);
});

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

it("SAML-08 distinguishes expired proof from ordinary setup errors", async () => {
  request.mockRejectedValueOnce(
    Object.assign(new Error("Sign in again"), {
      isAxiosError: true,
      response: { data: { code: "REAUTHENTICATE" } },
    }),
  );
  renderSettings();
  expect(
    await screen.findByRole("button", { name: "Sign in again" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it("SAML-01 explains oversized metadata and prevents testing or activating unsaved changes", async () => {
  const { container } = renderSettings();
  await screen.findByRole("button", { name: "Test and connect my account" });
  fireEvent.click(screen.getByRole("checkbox"));
  expect(
    screen.getByRole("button", { name: "Require company SSO" }),
  ).toBeEnabled();
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("Missing metadata file input");
  fireEvent.change(input, {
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
  expect(
    screen.getByRole("button", { name: "Save SAML connection" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Test and connect my account" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Require company SSO" }),
  ).toBeDisabled();
  fireEvent.change(input, {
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
  expect(
    screen.getByRole("button", { name: "Test and connect my account" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Require company SSO" }),
  ).toBeDisabled();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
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
    screen.queryByRole("button", { name: "Require company SSO" }),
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
    screen.queryByRole("button", { name: "Require company SSO" }),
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
