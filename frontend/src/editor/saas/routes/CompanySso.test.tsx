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

it.each(["saml-owner@example.com", undefined])(
  "SAML-02 preserves leader verification and reports the returned email (%s)",
  verifyLeaderCallback,
);

async function verifyLeaderCallback(email: string | undefined) {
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
        user: { email },
      },
    },
  });
  request.mockResolvedValueOnce({ active: false, teamName: "Company" });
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
  expect(screen.getByText("SAML sign-in verified")).toBeVisible();
  expect(screen.getByText("Team leader verified")).toBeVisible();
  if (email) expect(screen.getByText("Email address received")).toBeVisible();
  else {
    expect(screen.queryByText("Email address received")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Check your provider's email claim",
    );
  }
  expect(
    screen.getByRole("button", { name: "Return to SSO settings" }),
  ).toBeVisible();
  expect(request).toHaveBeenLastCalledWith("complete", "company-token", {
    attempt: "one-time-attempt",
    originalAccessToken: "original-token",
  });
}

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

it.each(["password", "email code"])(
  "SAML-01 requires successful %s verification before returning a stored session to setup",
  async (method) => {
    window.history.replaceState(null, "", "/company-sso?connect=1&setup=1");
    appSession.mockResolvedValue({
      data: {
        session: {
          access_token: "stale",
          user: { email: "owner@example.com" },
        },
      },
    });
    const fresh = {
      access_token: "fresh",
      user: { email: "owner@example.com" },
    };
    signInWithPassword.mockResolvedValue({
      data: { session: fresh },
      error: null,
    });
    signInWithOtp.mockResolvedValue({ error: null });
    verifyOtp.mockResolvedValue({ data: { session: fresh }, error: null });
    render(
      <MantineProvider>
        <CompanySso />
      </MantineProvider>,
    );
    const continueSetup = await screen.findByRole("button", {
      name: "Continue SSO setup",
    });
    expect(continueSetup).toBeDisabled();
    fireEvent.click(continueSetup);
    expect(setSession).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Existing account email"), {
      target: { value: "owner@example.com" },
    });
    if (method === "password") {
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "password" },
      });
      signInWithPassword.mockResolvedValueOnce({
        data: { session: null },
        error: new Error("Invalid credentials"),
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Verify existing account" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Invalid credentials",
      );
      expect(continueSetup).toBeDisabled();
      fireEvent.click(
        screen.getByRole("button", { name: "Verify existing account" }),
      );
    } else {
      fireEvent.click(
        screen.getByRole("button", { name: "Use an email verification code" }),
      );
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Email me a verification code",
        }),
      );
      fireEvent.change(
        await screen.findByLabelText("Email verification code"),
        {
          target: { value: "123456" },
        },
      );
      expect(continueSetup).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
    }
    await waitFor(() => expect(continueSetup).toBeEnabled());
    fireEvent.click(continueSetup);
    await waitFor(() => expect(setSession).toHaveBeenCalledWith(fresh));
    expect(request).not.toHaveBeenCalled();
  },
);

it("SAML-01 allows setup return after exchanging an original-account OAuth callback", async () => {
  window.history.replaceState(
    null,
    "",
    "/company-sso?connect=1&setup=1&proof=original&code=oauth-code",
  );
  const fresh = { access_token: "fresh", user: { email: "owner@example.com" } };
  originalSession.mockResolvedValue({ data: { session: fresh } });
  render(
    <StrictMode>
      <MantineProvider>
        <CompanySso />
      </MantineProvider>
    </StrictMode>,
  );
  const continueSetup = await screen.findByRole("button", {
    name: "Continue SSO setup",
  });
  await waitFor(() => expect(continueSetup).toBeEnabled());
  expect(exchange).toHaveBeenCalledWith("oauth-code", "original");
  fireEvent.click(continueSetup);
  await waitFor(() => expect(setSession).toHaveBeenCalledWith(fresh));
  expect(request).not.toHaveBeenCalled();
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
