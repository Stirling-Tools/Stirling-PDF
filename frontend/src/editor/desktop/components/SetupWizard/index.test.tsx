// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { SetupWizard } from "@editor/components/SetupWizard";

const { getConfig } = vi.hoisted(() => ({ getConfig: vi.fn() }));
vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: { getCurrentConfig: getConfig },
}));
vi.mock("@editor/services/authService", () => ({
  authService: {},
  AuthServiceError: class extends Error {},
}));
vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {},
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@mantine/core", () => {
  const Container = ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  );
  return {
    Center: Container,
    Stack: Container,
    Text: Container,
    Alert: Container,
    Loader: () => <div>Loading</div>,
  };
});
vi.mock("@editor/ui/Button", () => ({
  Button: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick: () => void;
  }) => <button onClick={onClick}>{children}</button>,
}));
vi.mock("@editor/components/SetupWizard/DesktopAuthLayout", () => ({
  DesktopAuthLayout: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@editor/components/SetupWizard/SaaSLoginScreen", () => ({
  SaaSLoginScreen: ({
    onSkipSignIn,
    onCompanySsoClick,
    onSelfHostedClick,
    onClose,
  }: {
    onCompanySsoClick: () => void;
    onSkipSignIn?: () => void;
    onSelfHostedClick?: () => void;
    onClose?: () => void;
  }) => (
    <div>
      Cloud sign-in
      <button onClick={onCompanySsoClick}>Company</button>
      {onSkipSignIn && <button>Skip</button>}
      {onSelfHostedClick && <button>Self-hosted</button>}
      {onClose && <button>Close</button>}
    </div>
  ),
}));
vi.mock("@editor/components/SetupWizard/CompanySsoLoginScreen", () => ({
  CompanySsoLoginScreen: ({ connectionId }: { connectionId?: string }) => (
    <div>Company sign-in {connectionId ?? "any"}</div>
  ),
}));
vi.mock("@editor/components/SetupWizard/SaaSSignupScreen", () => ({
  SaaSSignupScreen: () => null,
}));
vi.mock("@editor/components/SetupWizard/ServerSelectionScreen", () => ({
  ServerSelectionScreen: () => null,
}));
vi.mock("@editor/components/SetupWizard/SelfHostedLoginScreen", () => ({
  SelfHostedLoginScreen: () => null,
}));
vi.mock("@editor/components/shared/DisabledButtonWithTooltip", () => ({
  DisabledButtonWithTooltip: () => null,
}));

beforeEach(() => getConfig.mockReset());

it.each([
  { required: true, cloudOnly: true, skip: false, selfHosted: false },
  { required: true, cloudOnly: false, skip: false, selfHosted: true },
  { required: false, cloudOnly: true, skip: true, selfHosted: false },
  { required: false, cloudOnly: false, skip: true, selfHosted: true },
])(
  "applies independent sign-in policies: %j",
  async ({ required, cloudOnly, skip, selfHosted }) => {
    getConfig.mockResolvedValue({
      mode: "saas",
      lock_connection_mode: false,
      require_sign_in: required,
      cloud_only: cloudOnly,
    });
    render(<SetupWizard onComplete={() => {}} onClose={() => {}} />);
    await screen.findByText("Cloud sign-in");
    expect(!!screen.queryByRole("button", { name: "Skip" })).toBe(skip);
    expect(!!screen.queryByRole("button", { name: "Self-hosted" })).toBe(
      selfHosted,
    );
    expect(!!screen.queryByRole("button", { name: "Close" })).toBe(!required);
  },
);

it("offers policy retries without showing unrestricted sign-in choices", async () => {
  getConfig.mockRejectedValue(new Error("Store unavailable"));
  const onComplete = vi.fn();
  render(<SetupWizard onComplete={onComplete} />);
  await screen.findByText("setup.error.policyUnavailable");
  expect(screen.queryByText("Cloud sign-in")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "common.retry" }));
  await screen.findByText("setup.error.policyUnavailable");
  getConfig.mockResolvedValue({
    mode: "saas",
    require_sign_in: true,
    cloud_only: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "common.retry" }));
  await screen.findByText("Cloud sign-in");
  expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Self-hosted" })).toBeNull();
  expect(onComplete).not.toHaveBeenCalled();
});

it("offers only company sign-in when a company link is provisioned", async () => {
  getConfig.mockResolvedValue({
    mode: "saas",
    require_sign_in: true,
    cloud_only: true,
    company_sso_connection: "company",
  });
  render(<SetupWizard onComplete={() => {}} />);
  await screen.findByText("Company sign-in company");
  expect(screen.queryByText("Cloud sign-in")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("opens company sign-in from the cloud screen and returns with Back", async () => {
  getConfig.mockResolvedValue({ mode: "saas", lock_connection_mode: false });
  render(<SetupWizard onComplete={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Company" }));
  await screen.findByText("Company sign-in any");
  fireEvent.click(screen.getByRole("button", { name: "common.back" }));
  await screen.findByText(/Cloud sign-in/);
});
