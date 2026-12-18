// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { StrictMode } from "react";
import CompanySso from "@editor/routes/CompanySso";
import * as app from "@editor/constants/app";
import {
  rememberPendingDestination,
  resetPendingDestinationForTests,
} from "@editor/services/pendingDestination";
import { hasChosenRunLocation } from "@editor/components/runLocation/runLocationChosen";

const {
  request,
  companySession,
  originalSession,
  exchange,
  appSession,
  signInWithSSO,
  signInWithPassword,
  signInWithOtp,
  verifyOtp,
  setSession,
  signOut,
} = vi.hoisted(() => ({
  request: vi.fn(),
  companySession: vi.fn(),
  originalSession: vi.fn(),
  exchange: vi.fn(),
  appSession: vi.fn(),
  signInWithSSO: vi.fn(),
  signInWithPassword: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  setSession: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("@editor/services/companySso", () => ({
  companySsoRequest: request,
  companyAuth: { auth: { getSession: companySession, signInWithSSO } },
  originalAuth: {
    auth: {
      getSession: originalSession,
      signInWithPassword,
      signInWithOtp,
      verifyOtp,
    },
  },
  companySsoError: (e: Error) => e.message,
  exchangeCompanyCode: exchange,
}));
vi.mock("@editor/auth/supabase", () => ({
  supabase: { auth: { getSession: appSession, setSession, signOut } },
}));
vi.mock("@editor/hooks/useTranslation", () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  resetPendingDestinationForTests();
  window.history.replaceState(null, "", "/company-sso?connection=company-1");
  companySession.mockResolvedValue({ data: { session: null } });
  originalSession.mockResolvedValue({ data: { session: null } });
  appSession.mockResolvedValue({ data: { session: null } });
  exchange.mockResolvedValue({ error: null });
  signInWithSSO.mockResolvedValue({ data: {}, error: null });
  setSession.mockResolvedValue({ error: null });
  signOut.mockResolvedValue({ error: null });
});

it("SAML-04 lets a blocked session return to login without signing out other devices", async () => {
  window.history.replaceState(null, "", "/company-sso");
  appSession.mockResolvedValue({ data: { session: { user: {} } } });
  sessionStorage.setItem("company-sso-attempt", "stale");
  sessionStorage.setItem("company-original-session", "proof");
  sessionStorage.setItem("stirling.workbench.session", "previous");
  localStorage.setItem("preference", "kept");
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );

  const exit = await screen.findByRole("button", {
    name: "Sign out and switch accounts",
  });
  await waitFor(() => expect(exit).toBeEnabled());
  expect(signOut).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Work email")).toBeVisible();
  expect(screen.queryByText(/existing.*account|try again/i)).toBeNull();
  fireEvent.click(exit);
  await waitFor(() =>
    expect(sessionStorage.getItem("company-sso-attempt")).toBeNull(),
  );
  expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
  expect(sessionStorage.getItem("company-original-session")).toBeNull();
  expect(sessionStorage.getItem("stirling.workbench.session")).toBeNull();
  expect(localStorage.getItem("preference")).toBe("kept");
  expect(request).not.toHaveBeenCalled();
});

it("SAML-04 keeps the session available for retry when sign-out fails", async () => {
  appSession.mockResolvedValue({ data: { session: { user: {} } } });
  signOut.mockResolvedValue({ error: new Error("Sign-out failed") });
  sessionStorage.setItem("company-sso-attempt", "pending");
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  const exit = await screen.findByRole("button", {
    name: "Sign out and switch accounts",
  });
  await waitFor(() => expect(exit).toBeEnabled());
  fireEvent.click(exit);
  expect(await screen.findByRole("alert")).toHaveTextContent("Sign-out failed");
  expect(exit).toBeEnabled();
  expect(sessionStorage.getItem("company-sso-attempt")).toBe("pending");
});

it("SAML-03 lets a guest go back without signing out or offering account conversion", async () => {
  window.history.replaceState(null, "", "/company-sso");
  appSession.mockResolvedValue({
    data: { session: { user: { is_anonymous: true } } },
  });
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  const back = screen.getByRole("button", { name: "Back to sign in" });
  await waitFor(() => expect(back).toBeEnabled());
  expect(screen.queryByText(/existing.*account/i)).toBeNull();
  fireEvent.click(back);
  await waitFor(() => expect(back).toBeEnabled());
  expect(signOut).not.toHaveBeenCalled();
});

it.each([
  [
    "/oauth/consent?authorization_id=test",
    "/oauth/consent?authorization_id=test",
  ],
  ["//other.example", "/"],
])(
  "SAML-03 installs the admitted session and returns to a safe destination (%s)",
  async (next, expected) => {
    rememberPendingDestination(next);
    const destination = vi.spyOn(app, "absoluteWithBasePath");
    window.history.replaceState(
      null,
      "",
      "/company-sso?connection=company-1&code=fresh",
    );
    sessionStorage.setItem("company-sso-attempt", "one-time-attempt");
    sessionStorage.setItem("company-sso-connection", "company-1");
    companySession.mockResolvedValue({
      data: {
        session: {
          access_token: "company-token",
          user: { email: "member@example.com" },
        },
      },
    });
    request.mockResolvedValue({ active: true, teamName: "Company" });
    render(
      <MantineProvider>
        <CompanySso />
      </MantineProvider>,
    );
    await waitFor(() => expect(hasChosenRunLocation()).toBe(true));
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith("complete", "company-token", {
      attempt: "one-time-attempt",
      originalAccessToken: undefined,
    });
    expect(sessionStorage.getItem("company-sso-attempt")).toBeNull();
    expect(destination).toHaveBeenCalledWith(expected);
    destination.mockRestore();
    expect(setSession).toHaveBeenCalledWith({
      access_token: "company-token",
      user: { email: "member@example.com" },
    });
  },
);

it("SAML-03 returns an expired attempt to the single company sign-in action", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?connection=company-1&code=fresh",
  );
  sessionStorage.setItem("company-sso-attempt", "expired");
  sessionStorage.setItem("company-sso-connection", "company-1");
  companySession.mockResolvedValue({ data: { session: { user: {} } } });
  request.mockRejectedValueOnce({
    isAxiosError: true,
    message: "Attempt expired",
    response: { data: { code: "ATTEMPT_EXPIRED" } },
  });
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Attempt expired");
  expect(
    screen.getByRole("button", { name: "Continue with company SSO" }),
  ).toBeEnabled();
  expect(
    screen.queryByText(/existing.*account|start company sign-in again/i),
  ).toBeNull();
  expect(sessionStorage.getItem("company-sso-attempt")).toBeNull();
});

it.each(["", "&connect=1"])(
  "SAML-03 only offers company sign-in on a team link (%s)",
  async (query) => {
    window.history.replaceState(
      null,
      "",
      "/company-sso?connection=company-1" + query,
    );
    appSession.mockResolvedValue({
      data: { session: { access_token: "app-token", user: {} } },
    });
    request.mockResolvedValueOnce({
      attempt: "one-time-attempt",
      providerId: "provider-1",
    });
    render(
      <MantineProvider>
        <CompanySso />
      </MantineProvider>,
    );
    const start = screen.getByRole("button", {
      name: "Continue with company SSO",
    });
    await waitFor(() => expect(start).toBeEnabled());
    expect(screen.queryByText(/existing.*account|cancel linking/i)).toBeNull();
    expect(screen.queryByLabelText("Work email")).toBeNull();
    fireEvent.click(start);
    await waitFor(() => expect(signInWithSSO).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledExactlyOnceWith("start", undefined, {
      connectionId: "company-1",
    });
    const callback = new URL(signInWithSSO.mock.calls[0][0].options.redirectTo);
    expect(callback.searchParams.has("connect")).toBe(false);
  },
);

it("SAML-02 restores both identities after verification with a social provider", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?connection=company-1&proof=original&code=original-code",
  );
  sessionStorage.setItem("company-sso-attempt", "one-time-attempt");
  sessionStorage.setItem("company-sso-connection", "company-1");
  const user = { email: "member@example.com" };
  originalSession.mockResolvedValue({
    data: { session: { access_token: "original-token", user } },
  });
  companySession.mockResolvedValue({
    data: { session: { access_token: "company-token", user } },
  });
  request.mockResolvedValueOnce({ active: true, teamName: "Company" });
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  const confirm = await screen.findByRole("button", {
    name: "Connect my existing account",
  });
  await waitFor(() => expect(confirm).toBeEnabled());
  expect(exchange).toHaveBeenCalledWith("original-code", "original");
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(setSession).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledExactlyOnceWith("complete", "company-token", {
    attempt: "one-time-attempt",
    originalAccessToken: "original-token",
  });
});

it("SAML-03 uses only the work email for company discovery", async () => {
  window.history.replaceState(null, "", "/company-sso");
  request
    .mockResolvedValueOnce({ connectionId: "company-1" })
    .mockResolvedValueOnce({ attempt: "attempt", providerId: "provider-1" });
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  fireEvent.change(screen.getByLabelText("Work email"), {
    target: { value: "owner@company.example" },
  });
  const start = screen.getByRole("button", {
    name: "Continue with company SSO",
  });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("discover", undefined, {
      email: "owner@company.example",
    }),
  );
  expect(request).toHaveBeenCalledWith("start", undefined, {
    connectionId: "company-1",
  });
});

it("SAML-03 never auto-admits a stored session without a fresh callback", async () => {
  sessionStorage.setItem("company-sso-attempt", "old-attempt");
  sessionStorage.setItem("company-sso-connection", "company-1");
  companySession.mockResolvedValue({
    data: {
      session: { access_token: "stale", user: { email: "old@example.com" } },
    },
  });
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Continue with company SSO" }),
    ).not.toBeDisabled(),
  );
  expect(
    screen.queryByRole("button", { name: "Continue to my company team" }),
  ).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});

it("SAML-01 completes the leader test once with the current app session and no login screen", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?setup=1&connection=company-1&code=company-code",
  );
  sessionStorage.setItem("company-sso-attempt", "owner-test");
  sessionStorage.setItem("company-sso-setup", "owner-test");
  sessionStorage.setItem("company-sso-session", "temporary");
  sessionStorage.setItem("company-sso-connection", "company-1");
  const session = {
    access_token: "company",
    user: { email: "owner@company.example" },
  };
  companySession.mockResolvedValue({ data: { session } });
  originalSession.mockResolvedValue({
    data: { session: { access_token: "unrelated", user: {} } },
  });
  appSession.mockResolvedValue({
    data: { session: { access_token: "owner", user: {} } },
  });
  request.mockResolvedValueOnce({ active: false, teamName: "Company" });
  render(
    <StrictMode>
      <MantineProvider>
        <CompanySso />
      </MantineProvider>
    </StrictMode>,
  );
  expect(screen.queryByLabelText("Password")).toBeNull();
  await waitFor(() =>
    expect(sessionStorage.getItem("company-sso-setup")).toBeNull(),
  );
  expect(setSession).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledExactlyOnceWith("complete", "company", {
    attempt: "owner-test",
    originalAccessToken: "owner",
  });
  expect(sessionStorage.getItem("company-sso-session")).toBeNull();
  expect(signInWithPassword).not.toHaveBeenCalled();
  expect(originalSession).not.toHaveBeenCalled();
});

it("SAML-01 a setup URL alone cannot convert an ordinary login attempt", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?setup=1&connection=company-1&code=code",
  );
  sessionStorage.setItem("company-sso-attempt", "ordinary");
  sessionStorage.setItem("company-sso-connection", "company-1");
  companySession.mockResolvedValue({
    data: { session: { access_token: "saml", user: {} } },
  });
  appSession.mockResolvedValue({
    data: { session: { access_token: "owner", user: {} } },
  });
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  await screen.findByRole("alert");
  expect(request).not.toHaveBeenCalled();
  expect(setSession).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Password")).toBeNull();
});

it("SAML-08 explains a missing email claim and returns the leader to settings", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?setup=1&connection=company-1&error_code=saml_assertion_no_email",
  );
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /map the email claim/,
  );
  expect(screen.getByText("Return to SSO settings")).toBeVisible();
  expect(request).not.toHaveBeenCalled();
  expect(setSession).not.toHaveBeenCalled();
});

async function openVerification() {
  window.history.replaceState(
    null,
    "",
    "/company-sso?connection=company-1&code=fresh",
  );
  sessionStorage.setItem("company-sso-attempt", "pending");
  sessionStorage.setItem("company-sso-connection", "company-1");
  companySession.mockResolvedValue({
    data: {
      session: { access_token: "saml", user: { email: "alex@example.com" } },
    },
  });
  request.mockRejectedValueOnce({
    isAxiosError: true,
    message: "Verify your account",
    response: { data: { code: "ACCOUNT_CONNECTION_REQUIRED" } },
  });
  render(
    <StrictMode>
      <MantineProvider>
        <CompanySso />
      </MantineProvider>
    </StrictMode>,
  );
  await screen.findByRole("button", { name: "Cancel linking" });
}

it("SAML-02 treats account proof as a normal step with a single cancel action", async () => {
  await openVerification();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Back to sign in")).toBeNull();
  expect(screen.getByLabelText("Existing account email")).toHaveValue(
    "alex@example.com",
  );
  expect(screen.queryByText("Connect my existing account")).toBeNull();
  expect(request).toHaveBeenCalledOnce();
  expect(setSession).not.toHaveBeenCalled();
  sessionStorage.setItem("company-original-session", "proof");
  fireEvent.click(screen.getByRole("button", { name: "Cancel linking" }));
  expect(sessionStorage.getItem("company-sso-attempt")).toBeNull();
  expect(sessionStorage.getItem("company-original-session")).toBeNull();
  expect(signOut).not.toHaveBeenCalled();
});

it("SAML-02 verifies an email code instead of a password before explicit confirmation", async () => {
  signInWithOtp.mockResolvedValue({ error: null });
  verifyOtp.mockResolvedValue({
    data: {
      session: { access_token: "proof", user: { email: "alex@example.com" } },
    },
    error: null,
  });
  await openVerification();
  fireEvent.click(screen.getByText("Use an email verification code"));
  expect(screen.queryByLabelText("Password")).toBeNull();
  fireEvent.click(screen.getByText("Email me a verification code"));
  const code = await screen.findByLabelText("Email verification code");
  expect(signInWithOtp).toHaveBeenCalledWith({
    email: "alex@example.com",
    options: expect.objectContaining({ shouldCreateUser: false }),
  });
  expect(screen.queryByText("Back to sign in")).toBeNull();
  fireEvent.change(code, { target: { value: "123456" } });
  fireEvent.click(screen.getByText("Verify code"));
  const confirm = await screen.findByRole("button", {
    name: "Connect my existing account",
  });
  expect(verifyOtp).toHaveBeenCalledWith({
    email: "alex@example.com",
    token: "123456",
    type: "email",
  });
  expect(signInWithPassword).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText("Email verification code")).toBeNull();
  request.mockResolvedValueOnce({ active: true });
  fireEvent.click(confirm);
  await waitFor(() => expect(setSession).toHaveBeenCalledOnce());
  expect(request).toHaveBeenLastCalledWith("complete", "saml", {
    attempt: "pending",
    originalAccessToken: "proof",
  });
});

it("SAML-02 clears a pending code when switching to password and allows retry after a real error", async () => {
  signInWithOtp.mockResolvedValue({ error: null });
  signInWithPassword
    .mockResolvedValueOnce({ error: new Error("Incorrect password") })
    .mockResolvedValueOnce({
      data: {
        session: { access_token: "proof", user: { email: "alex@example.com" } },
      },
      error: null,
    });
  await openVerification();
  fireEvent.click(screen.getByText("Use an email verification code"));
  fireEvent.click(screen.getByText("Email me a verification code"));
  fireEvent.change(await screen.findByLabelText("Email verification code"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByText("Use a password instead"));
  expect(screen.queryByLabelText("Email verification code")).toBeNull();
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "incorrect" },
  });
  fireEvent.click(screen.getByText("Verify existing account"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Incorrect password",
  );
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "correct" },
  });
  fireEvent.click(screen.getByText("Verify existing account"));
  expect(await screen.findByText("Connect my existing account")).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(verifyOtp).not.toHaveBeenCalled();
  expect(setSession).not.toHaveBeenCalled();
});

it("SAML-02 returns to verification if the current account proof is stale", async () => {
  const user = { email: "alex@example.com" };
  appSession.mockResolvedValue({
    data: { session: { access_token: "old", user } },
  });
  await openVerification();
  request.mockRejectedValueOnce({
    isAxiosError: true,
    message: "Sign in again",
    response: { data: { code: "REAUTHENTICATE" } },
  });
  fireEvent.click(await screen.findByText("Connect my existing account"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Sign in again");
  expect(screen.getByLabelText("Password")).toBeVisible();
  expect(screen.queryByText("Sign out and switch accounts")).toBeNull();
  expect(setSession).not.toHaveBeenCalled();
});

it("shows failed callbacks without provisioning an application account", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?connection=company-1&error=access_denied",
  );
  render(
    <StrictMode>
      <MantineProvider>
        <CompanySso />
      </MantineProvider>
    </StrictMode>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "cancelled or failed",
  );
  expect(
    screen.queryByText(/existing.*account|start company sign-in again/i),
  ).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("does not reuse an attempt or company identity from a different team", async () => {
  sessionStorage.setItem("company-sso-attempt", "old-attempt");
  sessionStorage.setItem("company-sso-connection", "other-company");
  companySession.mockResolvedValue({
    data: {
      session: {
        access_token: "other-company-token",
        user: { email: "old@example.com" },
      },
    },
  });
  render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Continue with company SSO" }),
    ).not.toBeDisabled(),
  );
  expect(
    screen.queryByRole("button", { name: "Continue to my company team" }),
  ).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});
