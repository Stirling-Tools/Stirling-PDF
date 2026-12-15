import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { StrictMode } from "react";
import CompanySso from "@editor/routes/CompanySso";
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
  supabase: { auth: { getSession: appSession, setSession } },
}));
vi.mock("@editor/hooks/useTranslation", () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/company-sso?connection=company-1");
  companySession.mockResolvedValue({ data: { session: null } });
  originalSession.mockResolvedValue({ data: { session: null } });
  appSession.mockResolvedValue({ data: { session: null } });
  exchange.mockResolvedValue({ error: null });
  signInWithSSO.mockResolvedValue({ data: {}, error: null });
  setSession.mockResolvedValue({ error: null });
});

it("SAML-03 installs the admitted company session before continuing into the browser app", async () => {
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
  const confirm = await screen.findByRole("button", {
    name: "Continue to my company team",
  });
  expect(request).not.toHaveBeenCalled();
  expect(setSession).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await screen.findByText("Your account is connected");
  expect(screen.queryByText("Team leader verified")).toBeNull();
  expect(request).toHaveBeenCalledWith("complete", "company-token", {
    attempt: "one-time-attempt",
    originalAccessToken: undefined,
  });
  expect(sessionStorage.getItem("company-sso-attempt")).toBeNull();
  expect(hasChosenRunLocation()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(hasChosenRunLocation()).toBe(true));
  expect(setSession).toHaveBeenCalledWith({
    access_token: "company-token",
    user: { email: "member@example.com" },
  });
});

it("SAML-02 preserves an existing member's proof across the SAML redirect", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?connection=company-1&connect=1",
  );
  originalSession.mockResolvedValue({
    data: {
      session: {
        access_token: "original-token",
        user: { email: "owner@example.com" },
      },
    },
  });
  request.mockResolvedValueOnce({
    attempt: "one-time-attempt",
    providerId: "provider-1",
  });
  const started = render(
    <MantineProvider>
      <CompanySso />
    </MantineProvider>,
  );
  const start = screen.getByRole("button", {
    name: "Continue with company SSO",
  });
  await waitFor(() => expect(start).not.toBeDisabled());
  fireEvent.click(start);
  await waitFor(() => expect(signInWithSSO).toHaveBeenCalledOnce());
  const callback = new URL(signInWithSSO.mock.calls[0][0].options.redirectTo);
  expect(callback.searchParams.get("connect")).toBe("1");
  started.unmount();

  callback.searchParams.set("code", "company-code");
  window.history.replaceState(null, "", callback);
  companySession.mockResolvedValue({
    data: {
      session: {
        access_token: "company-token",
        user: { email: "saml-owner@example.com" },
      },
    },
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
  await waitFor(() => expect(confirm).not.toBeDisabled());
  expect(
    screen.getByRole("heading", { name: "Verify your existing account" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Continue to my company team" }),
  ).not.toBeInTheDocument();
  fireEvent.click(confirm);
  await screen.findByText("Your account is connected");
  expect(request).toHaveBeenLastCalledWith("complete", "company-token", {
    attempt: "one-time-attempt",
    originalAccessToken: "original-token",
  });
});

it("SAML-02 keeps company discovery separate from the existing account email", async () => {
  window.history.replaceState(null, "", "/company-sso?connect=1");
  originalSession.mockResolvedValue({
    data: {
      session: {
        access_token: "original-token",
        user: { email: "owner@personal.example" },
      },
    },
  });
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
  fireEvent.change(screen.getByLabelText("Existing account email"), {
    target: { value: "owner@personal.example" },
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
  expect(request).toHaveBeenCalledWith("start", "original-token", {
    connectionId: "company-1",
  });
});

it("never offers a stored company session without its browser ceremony", async () => {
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
