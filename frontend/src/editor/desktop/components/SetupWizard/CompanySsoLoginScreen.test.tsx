// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { beforeEach, expect, it, vi } from "vitest";
import { CompanySsoLoginScreen } from "@editor/components/SetupWizard/CompanySsoLoginScreen";
import { AuthServiceError } from "@editor/services/authService";

const state = vi.hoisted(() => ({
  login: vi.fn(),
  cancel: vi.fn(),
  discover: vi.fn(),
  open: vi.fn(),
  replaced: vi.fn(),
}));
vi.mock("@editor/services/authService", () => ({
  authService: {
    loginWithCompanySso: state.login,
    cancelBrowserLogin: state.cancel,
    discoverCompanySso: state.discover,
    accountReplacedByCompanySso: state.replaced,
  },
  AuthServiceError: class extends Error {
    constructor(
      message: string,
      public code?: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("@editor/platform/openExternal", () => ({ openExternal: state.open }));

const onSuccess = vi.fn();
function show(company?: string) {
  vi.stubEnv("VITE_SAAS_FRONTEND_URL", "https://stirling.example/app");
  const view = render(
    <MantineProvider>
      <CompanySsoLoginScreen
        connectionId={company === undefined ? "company" : undefined}
        onSuccess={onSuccess}
        loading={false}
        error={null}
      />
    </MantineProvider>,
  );
  if (company !== undefined)
    fireEvent.change(screen.getByLabelText("setup.companySso.company"), {
      target: { value: company },
    });
  fireEvent.click(screen.getByRole("button", { name: "companySso.signIn" }));
  return view;
}

beforeEach(() => {
  vi.resetAllMocks();
  state.replaced.mockResolvedValue(null);
});

it("completes setup after company sign-in", async () => {
  const user = { username: "user" };
  state.login.mockResolvedValue(user);
  show();
  await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledWith(user));
  expect(state.login.mock.calls[0][0]).toBe("company");
});

it("lets the user cancel and try again without showing an error", async () => {
  let reject: (error: Error) => void = () => {};
  state.login.mockReturnValue(new Promise((_, fail) => (reject = fail)));
  state.cancel.mockImplementation(() =>
    reject(
      new AuthServiceError(
        "browser_login_cancelled",
        "browser_login_cancelled",
      ),
    ),
  );
  show();
  fireEvent.click(await screen.findByRole("button", { name: "cancel" }));
  await screen.findByRole("button", { name: "companySso.signIn" });
  expect(screen.queryByText("browser_login_cancelled")).toBeNull();
});

it("sends an existing member to the company page to connect their account", async () => {
  state.login.mockRejectedValue(
    new AuthServiceError("Connect", "ACCOUNT_CONNECTION_REQUIRED"),
  );
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "setup.companySso.link" }),
  );
  expect(state.open).toHaveBeenCalledWith(
    "https://stirling.example/app/company-sso?connection=company",
  );
});

it("shows any other refusal", async () => {
  state.login.mockRejectedValue(
    new AuthServiceError("Ask your team leader", "WRONG_TEAM"),
  );
  show();
  await screen.findByText("Ask your team leader");
  expect(onSuccess).not.toHaveBeenCalled();
});

it("finds the company from a work email", async () => {
  state.discover.mockResolvedValue("found");
  state.login.mockResolvedValue({ username: "user" });
  show(" user@example.org ");
  await vi.waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(state.discover).toHaveBeenCalledWith("user@example.org");
  expect(state.login.mock.calls[0][0]).toBe("found");
});

it("uses a pasted company link without looking up an email", async () => {
  const id = "0b7e2f5c-6a1d-4c3e-9f80-1234567890ab";
  state.login.mockResolvedValue({ username: "user" });
  show(`https://stirling.example/app/company-sso?connection=${id}`);
  await vi.waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(state.discover).not.toHaveBeenCalled();
  expect(state.login.mock.calls[0][0]).toBe(id);
});

it("stops waiting for the browser when the user leaves", async () => {
  state.login.mockReturnValue(new Promise(() => {}));
  const { unmount } = show();
  await vi.waitFor(() => expect(state.login).toHaveBeenCalled());
  unmount();
  expect(state.cancel).toHaveBeenCalledOnce();
});

it("keeps waiting when the browser is opened again", async () => {
  const rejects: Array<(error: Error) => void> = [];
  state.login.mockImplementation(
    () => new Promise((_, reject) => rejects.push(reject)),
  );
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "setup.companySso.reopen" }),
  );
  await vi.waitFor(() => expect(rejects).toHaveLength(2));
  rejects[0](new AuthServiceError("cancelled", "browser_login_cancelled"));
  await Promise.resolve();
  expect(screen.getByRole("status")).toBeInTheDocument();
});

it("explains why an existing user has to sign in again", async () => {
  state.replaced.mockResolvedValue("user@example.org");
  render(
    <MantineProvider>
      <CompanySsoLoginScreen
        connectionId="company"
        onSuccess={onSuccess}
        loading={false}
        error={null}
      />
    </MantineProvider>,
  );
  await screen.findByText("setup.companySso.replaced");
});
