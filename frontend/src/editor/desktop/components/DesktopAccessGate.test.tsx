// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import type { AuthStatus } from "@editor/services/authService";
import { DesktopAccessGate } from "@editor/components/DesktopAccessGate";
import { QuickNavRailHost } from "@editor/components/shared/quickNav/QuickNavRailHost";
import {
  QuickNavHostProvider,
  useRegisterQuickNavView,
} from "@editor/contexts/QuickNavHostContext";

const state = vi.hoisted(() => ({
  getConfig: vi.fn(),
  validate: vi.fn(),
  expired: vi.fn(),
  replaced: vi.fn(),
  onAuth: (_status: AuthStatus) => {},
}));
vi.mock("@editor/hooks/useOfflineLicensed", () => ({
  useOfflineLicensed: () => false,
}));
vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: {
    getCurrentConfig: state.getConfig,
    subscribeToModeChanges: () => () => {},
  },
}));
vi.mock("@editor/services/authService", () => ({
  authService: {
    getAuthStatus: () => "unauthenticated",
    subscribeToAuth: (listener: (status: AuthStatus) => void) => {
      state.onAuth = listener;
      return () => {};
    },
    hasManagedSession: state.validate,
    getAuthToken: async () => "token",
    isTokenExpiringSoon: state.expired,
    accountReplacedByCompanySso: state.replaced,
  },
}));
vi.mock("@mantine/core", () => ({
  Center: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Stack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Loader: () => <div>Loading</div>,
}));
vi.mock("@editor/ui/Button", () => ({
  Button: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick: () => void;
  }) => <button onClick={onClick}>{children}</button>,
}));
vi.mock("@editor/components/SetupWizard", () => ({
  SetupWizard: () => <div>Required sign-in</div>,
}));
vi.mock("@editor/components/onboarding/OnboardingSlideShell", () => ({
  default: ({
    title,
    body,
    buttons,
    onAction,
    headerControl,
  }: {
    title?: ReactNode;
    body: ReactNode;
    buttons: { key: string; action: string }[];
    onAction: (action: string) => void;
    headerControl: string;
  }) => (
    <div role="dialog">
      {title}
      {body}
      {headerControl === "forward" && <span>Forward</span>}
      {buttons.map((button) => (
        <button key={button.key} onClick={() => onAction(button.action)}>
          Next
        </button>
      ))}
    </div>
  ),
  ShellHero: () => null,
}));
vi.mock("@editor/components/onboarding/slides/WelcomeSlide", () => ({
  default: () => ({ title: "Welcome", body: null }),
}));
vi.mock("@editor/hooks/useConnectedServer", () => ({
  useConnectedServer: () => true,
}));
vi.mock("@editor/hooks/useLocalProcessingOnly", () => ({
  useLocalProcessingOnly: () => false,
}));
vi.mock("@editor/ui/Icon", () => ({ Icon: () => null }));
vi.mock("@editor/components/shared/signing/SignMenu", () => ({
  SignMenu: () => null,
}));
vi.mock("@editor/components/shared/quickNav/QuickNavRailContainer", () => ({
  QuickNavRailContainer: () => <nav aria-label="App navigation" />,
}));

function WorkbenchWithNavigation() {
  useRegisterQuickNavView({}, {});
  return <div>Workbench</div>;
}

beforeEach(() => {
  localStorage.clear();
  state.getConfig.mockReset().mockResolvedValue({
    mode: "saas",
    require_sign_in: true,
    cloud_only: true,
  });
  state.validate.mockReset().mockResolvedValue(false);
  state.expired.mockReset().mockReturnValue(false);
  state.replaced.mockReset().mockResolvedValue(null);
});

it("withholds the workbench even if onboarding was previously completed", async () => {
  localStorage.setItem("stirling-desktop-onboarding-seen.v2", "true");
  render(
    <DesktopAccessGate>
      <div>Workbench</div>
    </DesktopAccessGate>,
  );
  expect(screen.queryByText("Workbench")).toBeNull();
  await screen.findByText("Required sign-in");
  expect(screen.queryByText("Workbench")).toBeNull();
});

it("admits a verified session and removes access on logout", async () => {
  state.validate.mockResolvedValue(true);
  render(
    <DesktopAccessGate>
      <div>Workbench</div>
    </DesktopAccessGate>,
  );
  await screen.findByText("Workbench");
  act(() => state.onAuth("authenticated"));
  state.validate.mockResolvedValue(false);
  act(() => state.onAuth("unauthenticated"));
  await screen.findByText("Required sign-in");
  expect(screen.queryByText("Workbench")).toBeNull();
});

it.each(["logout", "expiry"])(
  "hides the outer sidebar on %s and restores it after sign-in",
  async (reason) => {
    state.validate.mockResolvedValue(true);
    render(
      <MemoryRouter>
        <QuickNavHostProvider>
          <QuickNavRailHost />
          <DesktopAccessGate>
            <WorkbenchWithNavigation />
          </DesktopAccessGate>
        </QuickNavHostProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("navigation", { name: "App navigation" });

    state.validate.mockResolvedValue(false);
    if (reason === "logout") {
      act(() => state.onAuth("unauthenticated"));
    } else {
      state.expired.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("focus")));
    }
    await screen.findByText("Required sign-in");
    expect(screen.queryByText("Workbench")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("navigation")).toBeNull());

    state.expired.mockReturnValue(false);
    state.validate.mockResolvedValue(true);
    act(() => state.onAuth("authenticated"));
    await screen.findByText("Workbench");
    expect(
      await screen.findByRole("navigation", { name: "App navigation" }),
    ).toBeInTheDocument();
  },
);

it("does not let an in-flight validation reopen access after logout", async () => {
  let resolve: (value: boolean) => void = () => {};
  state.validate.mockReturnValueOnce(
    new Promise<boolean>((done) => {
      resolve = done;
    }),
  );
  render(
    <DesktopAccessGate>
      <div>Workbench</div>
    </DesktopAccessGate>,
  );
  await waitFor(() => expect(state.validate).toHaveBeenCalled());
  act(() => state.onAuth("authenticated"));
  act(() => state.onAuth("unauthenticated"));
  await act(async () => resolve(true));
  await screen.findByText("Required sign-in");
  expect(screen.queryByText("Workbench")).toBeNull();
});

it("allows unmanaged guest use without validating a session", async () => {
  state.getConfig.mockResolvedValue({ mode: "local", require_sign_in: false });
  render(
    <DesktopAccessGate>
      <div>Workbench</div>
    </DesktopAccessGate>,
  );
  await screen.findByText("Workbench");
  expect(state.validate).not.toHaveBeenCalled();
});

it("closes access on expiry even while a refresh request is pending", async () => {
  state.validate
    .mockResolvedValueOnce(true)
    .mockReturnValue(new Promise(() => {}));
  render(
    <DesktopAccessGate>
      <div>Workbench</div>
    </DesktopAccessGate>,
  );
  await screen.findByText("Workbench");
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(state.validate).toHaveBeenCalledTimes(2));
  state.expired.mockReturnValue(true);
  act(() => window.dispatchEvent(new Event("focus")));
  await screen.findByText("Required sign-in");
  expect(screen.queryByText("Workbench")).toBeNull();
});

it("does not grant access when policy loading fails", async () => {
  state.getConfig.mockRejectedValue(new Error("Unreadable policy"));
  render(
    <DesktopAccessGate>
      <div>Workbench</div>
    </DesktopAccessGate>,
  );
  await screen.findByText("setup.error.policyUnavailable");
  expect(screen.queryByText("Workbench")).toBeNull();
});

it("notifies the parent when a failed policy load succeeds on retry", async () => {
  state.getConfig.mockRejectedValue(new Error("Unreadable policy"));
  const onConfigLoaded = vi.fn();
  render(
    <DesktopAccessGate onConfigLoaded={onConfigLoaded}>
      Workbench
    </DesktopAccessGate>,
  );
  await screen.findByText("setup.error.policyUnavailable");
  expect(onConfigLoaded).not.toHaveBeenCalled();
  const config = { mode: "saas", require_sign_in: true };
  state.getConfig.mockResolvedValue(config);
  fireEvent.click(screen.getByRole("button", { name: "common.retry" }));
  await screen.findByText("Required sign-in");
  expect(onConfigLoaded).toHaveBeenCalledWith(config);
  expect(screen.queryByText("Workbench")).toBeNull();
});

it.each([false, undefined])(
  "shows navigation for unmanaged configs with require_sign_in=%s",
  async (required) => {
    state.getConfig.mockResolvedValue({
      mode: "local",
      require_sign_in: required,
    });
    render(
      <MemoryRouter>
        <QuickNavHostProvider>
          <QuickNavRailHost />
          <DesktopAccessGate>
            <WorkbenchWithNavigation />
          </DesktopAccessGate>
        </QuickNavHostProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("navigation", { name: "App navigation" });
    expect(state.validate).not.toHaveBeenCalled();
  },
);

it("welcomes a new company user once, then offers only sign-in", async () => {
  state.getConfig.mockResolvedValue({
    mode: "saas",
    require_sign_in: true,
    cloud_only: true,
    company_sso_connection: "company",
  });
  const view = render(<DesktopAccessGate>Workbench</DesktopAccessGate>);
  await screen.findByText("Welcome");
  expect(screen.queryByText("Required sign-in")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByText("Required sign-in");
  expect(screen.queryByText("Forward")).toBeNull();
  expect(screen.queryByText("Workbench")).toBeNull();
  view.unmount();

  render(<DesktopAccessGate>Workbench</DesktopAccessGate>);
  await screen.findByText("Required sign-in");
  expect(screen.queryByText("Welcome")).toBeNull();
});

it("takes someone who already used the app straight to company sign-in", async () => {
  state.getConfig.mockResolvedValue({
    mode: "saas",
    require_sign_in: true,
    company_sso_connection: "company",
  });
  state.replaced.mockResolvedValue("user@example.org");
  render(<DesktopAccessGate>Workbench</DesktopAccessGate>);
  await screen.findByText("Required sign-in");
  expect(screen.queryByText("Welcome")).toBeNull();
});
