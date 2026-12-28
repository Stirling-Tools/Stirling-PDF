import { beforeEach, expect, it, vi } from "vitest";
import { AuthService } from "@editor/services/authService";
import { AxiosError } from "axios";

const state = vi.hoisted(() => ({
  invoke: vi.fn(),
  getConfig: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  allowSelfHosted: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: state.invoke,
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: {
    getCurrentConfig: state.getConfig,
    assertSelfHostedAllowed: state.allowSelfHosted,
  },
}));
vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {},
}));
vi.mock("@editor/services/tauriHttpClient", () => ({
  default: { post: state.post },
}));
vi.mock("@editor/constants/connection", () => ({
  STIRLING_SAAS_URL: "https://cloud.example.org",
  STIRLING_SAAS_BACKEND_API_URL: "https://api.example.org",
  SUPABASE_KEY: "public-key",
  DESKTOP_DEEP_LINK_CALLBACK: "stirlingpdf://auth",
}));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return {
    ...actual,
    default: { ...actual.default, get: state.get, post: state.post },
  };
});

function token(expiresIn: number, claims: object = {}) {
  return `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expiresIn, ...claims }))}.signature`;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  localStorage.clear();
  state.getConfig.mockResolvedValue({
    mode: "saas",
    require_sign_in: true,
    cloud_only: true,
  });
  state.invoke.mockResolvedValue(token(3600));
  state.get.mockResolvedValue({ data: { id: "user-id", is_anonymous: false } });
});

it.each(["saas", "selfhosted"])(
  "retains verified %s access after refresh even if account validation goes offline",
  async (mode) => {
    const serverUrl =
      mode === "saas"
        ? "https://cloud.example.org"
        : "https://self.example.org";
    state.getConfig.mockResolvedValue({
      mode,
      server_config: { url: serverUrl },
    });
    state.get.mockResolvedValue({ data: { id: "user-id", username: "user" } });
    const service = new AuthService();
    expect(await service.hasManagedSession()).toBe(true);
    const refreshed = token(7200);
    state.post.mockResolvedValue({ data: { access_token: refreshed } });
    state.get.mockRejectedValue(new AxiosError("Offline", "ERR_NETWORK"));
    expect(
      await (mode === "saas"
        ? service.refreshSupabaseToken(serverUrl)
        : service.refreshToken(serverUrl)),
    ).toBe(true);
    expect(await service.hasManagedSession()).toBe(true);
    expect(state.get).toHaveBeenCalledTimes(1);
  },
);

it("does not extend verification to a refresh from another server", async () => {
  const service = new AuthService();
  expect(await service.hasManagedSession()).toBe(true);
  state.post.mockResolvedValue({ data: { access_token: token(7200) } });
  await service.refreshToken("https://other.example.org");
  state.get.mockRejectedValue(new AxiosError("Offline", "ERR_NETWORK"));
  expect(await service.hasManagedSession()).toBe(false);
});

it("revalidates when the connection mode changes even at the same URL", async () => {
  const service = new AuthService();
  expect(await service.hasManagedSession()).toBe(true);
  state.getConfig.mockResolvedValue({
    mode: "selfhosted",
    server_config: { url: "https://cloud.example.org" },
  });
  state.get.mockRejectedValue(new AxiosError("Offline", "ERR_NETWORK"));
  expect(await service.hasManagedSession()).toBe(false);
});

it.each([undefined, 408, 429, 503])(
  "retains an unexpired verified session after a transient refresh failure (%s)",
  async (status) => {
    const service = new AuthService();
    expect(await service.hasManagedSession()).toBe(true);
    state.post.mockRejectedValue(
      Object.assign(new AxiosError("Temporarily unavailable"), {
        response: status ? { status } : undefined,
      }),
    );
    expect(
      await service.refreshSupabaseToken("https://cloud.example.org"),
    ).toBe(false);
    expect(await service.hasManagedSession()).toBe(true);
    expect(state.invoke).not.toHaveBeenCalledWith("clear_auth_token");
  },
);

it("revokes an expired session even when refresh is rate limited", async () => {
  state.invoke.mockResolvedValue(token(-60));
  const service = new AuthService();
  state.post.mockRejectedValue(
    Object.assign(new AxiosError("Rate limited"), {
      response: { status: 429 },
    }),
  );
  expect(await service.hasManagedSession()).toBe(false);
  expect(state.invoke).toHaveBeenCalledWith("clear_auth_token");
});

it("does not refresh or revoke a verified token before its actual expiry", async () => {
  state.invoke.mockResolvedValue(token(20));
  const service = new AuthService();
  const refresh = vi.spyOn(service, "refreshSupabaseToken");
  expect(await service.hasManagedSession()).toBe(true);
  state.get.mockRejectedValue(new AxiosError("Offline", "ERR_NETWORK"));
  expect(await service.hasManagedSession()).toBe(true);
  expect(refresh).not.toHaveBeenCalled();
});

it("revokes verification after an explicit refresh rejection", async () => {
  const service = new AuthService();
  expect(await service.hasManagedSession()).toBe(true);
  state.post.mockRejectedValue(
    Object.assign(new AxiosError("Unauthorized"), {
      response: { status: 401 },
    }),
  );
  await service.refreshSupabaseToken("https://cloud.example.org");
  expect(state.invoke).toHaveBeenCalledWith("clear_auth_token");
  state.get.mockRejectedValue(new AxiosError("Offline", "ERR_NETWORK"));
  expect(await service.hasManagedSession()).toBe(false);
});

it("does not admit an unverified session during a network failure", async () => {
  state.get.mockRejectedValue(new AxiosError("Offline", "ERR_NETWORK"));
  expect(await new AuthService().hasManagedSession()).toBe(false);
});

it("verifies a stored session against Cloud before admitting it", async () => {
  const service = new AuthService();
  expect(await service.hasManagedSession()).toBe(true);
  expect(state.get).toHaveBeenCalledWith(
    "https://cloud.example.org/auth/v1/user",
    expect.objectContaining({
      headers: expect.objectContaining({ apikey: "public-key" }),
    }),
  );
  expect(await service.hasManagedSession()).toBe(true);
  expect(state.get).toHaveBeenCalledTimes(1);
});

it("rejects an old self-hosted token that Cloud does not recognise", async () => {
  state.get.mockRejectedValue(new Error("Unauthorized"));
  expect(await new AuthService().hasManagedSession()).toBe(false);
});

it("rejects anonymous Cloud accounts", async () => {
  state.get.mockResolvedValue({ data: { id: "guest-id", is_anonymous: true } });
  expect(await new AuthService().hasManagedSession()).toBe(false);
});

it("requires successful refresh before admitting an expired token", async () => {
  state.invoke.mockResolvedValue(token(-60));
  const service = new AuthService();
  const refresh = vi
    .spyOn(service, "refreshSupabaseToken")
    .mockResolvedValue(false);
  expect(await service.hasManagedSession()).toBe(false);
  expect(refresh).toHaveBeenCalled();
  expect(state.get).not.toHaveBeenCalled();
});

it("does not validate a prohibited connection mode", async () => {
  state.getConfig.mockResolvedValue({
    mode: "selfhosted",
    cloud_only: true,
    server_config: { url: "https://self.example.org" },
  });
  expect(await new AuthService().hasManagedSession()).toBe(false);
  expect(state.get).not.toHaveBeenCalled();
});

it("checks policy before accepting self-hosted SSO tokens", async () => {
  state.allowSelfHosted.mockRejectedValue(new Error("Cloud required"));
  await expect(
    new AuthService().completeSelfHostedSession(
      "https://self.example.org",
      token(3600),
    ),
  ).rejects.toThrow("Cloud required");
  expect(state.get).not.toHaveBeenCalled();
  expect(state.invoke).not.toHaveBeenCalled();
});

const company = { connectionId: "company", providerId: "provider" };
const samlToken = (provider = company.providerId) =>
  token(3600, {
    amr: [{ method: "totp" }, { method: "sso/saml", provider }],
  });

function lockToCompany(stored: string) {
  state.getConfig.mockResolvedValue({
    mode: "saas",
    require_sign_in: true,
    cloud_only: true,
    company_sso_connection: company.connectionId,
  });
  let current: string | null = null;
  state.invoke.mockImplementation(async (command, args) => {
    if (command === "start_company_sso_login")
      return { access_token: stored, refresh_token: "refresh" };
    if (command === "save_auth_token") current = args.token;
    if (command === "get_auth_token") return current;
    return null;
  });
}

it("stores a company session only after the server admits it", async () => {
  vi.stubGlobal("window", new EventTarget());
  const storedToken = samlToken();
  lockToCompany(storedToken);
  state.post.mockResolvedValueOnce({
    data: { attempt: "attempt", providerId: company.providerId },
  });
  state.post.mockImplementationOnce(async () => {
    expect(state.invoke).not.toHaveBeenCalledWith(
      "save_auth_token",
      expect.anything(),
    );
    return { data: { active: true } };
  });
  const service = new AuthService();
  await service.loginWithCompanySso(company.connectionId, "ok", "error");
  expect(state.post).toHaveBeenLastCalledWith(
    "https://api.example.org/api/v1/company-sso/complete",
    { attempt: "attempt" },
    { headers: { Authorization: `Bearer ${storedToken}` } },
  );
  expect(await service.hasManagedSession()).toBe(true);
});

it("reports why the server refused and keeps no session", async () => {
  lockToCompany(samlToken());
  state.post
    .mockResolvedValueOnce({
      data: { attempt: "attempt", providerId: company.providerId },
    })
    .mockRejectedValueOnce(
      Object.assign(new AxiosError("Bad request"), {
        response: {
          status: 400,
          data: { code: "ACCOUNT_CONNECTION_REQUIRED", message: "Connect" },
        },
      }),
    );
  await expect(
    new AuthService().loginWithCompanySso("company", "ok", "error"),
  ).rejects.toMatchObject({
    code: "ACCOUNT_CONNECTION_REQUIRED",
    message: "Connect",
  });
  expect(state.invoke).not.toHaveBeenCalledWith(
    "save_auth_token",
    expect.anything(),
  );
});

it.each([
  ["an ordinary session", token(3600), company],
  ["another provider", samlToken("other"), company],
  ["a previous company", samlToken(), { ...company, connectionId: "previous" }],
  ["an unknown sign-in", samlToken(), null],
])("rejects %s once locked to a company", async (_name, stored, saved) => {
  lockToCompany(stored);
  localStorage.setItem("stirling_jwt", stored);
  if (saved)
    localStorage.setItem(
      "stirling-company-sso-provider",
      JSON.stringify(saved),
    );
  expect(await new AuthService().hasManagedSession()).toBe(false);
  expect(state.get).not.toHaveBeenCalled();
});

it("refuses every other sign-in method once locked to a company", async () => {
  lockToCompany(samlToken());
  const service = new AuthService();
  const cloud = "https://cloud.example.org";
  for (const attempt of [
    () => service.login(cloud, "user", "password"),
    () => service.loginWithOAuth("google", cloud, "ok", "error"),
    () => service.signUpSaas("user@example.org", "password"),
    () => service.completeSupabaseSession(token(3600), cloud),
  ])
    await expect(attempt()).rejects.toThrow("company single sign-on");
  expect(state.invoke).not.toHaveBeenCalled();
  expect(state.post).not.toHaveBeenCalled();
});

it("finds a company by work email and passes on the server's advice", async () => {
  state.post.mockResolvedValueOnce({ data: { connectionId: "company" } });
  const service = new AuthService();
  expect(await service.discoverCompanySso("user@example.org")).toBe("company");
  expect(state.post).toHaveBeenCalledWith(
    "https://api.example.org/api/v1/company-sso/discover",
    { email: "user@example.org" },
  );
  state.post.mockRejectedValueOnce(
    Object.assign(new AxiosError("Bad request"), {
      response: {
        status: 400,
        data: { code: "COMPANY_NOT_FOUND", message: "Use the link" },
      },
    }),
  );
  await expect(service.discoverCompanySso("x@y.z")).rejects.toThrow(
    "Use the link",
  );
});

it("names the account that company sign-in replaced, but not a company session", async () => {
  state.invoke.mockResolvedValue({
    username: "user",
    email: "user@example.org",
  });
  const replaced = () =>
    new AuthService().accountReplacedByCompanySso(company.connectionId);
  expect(await replaced()).toBe("user@example.org");
  localStorage.setItem(
    "stirling-company-sso-provider",
    JSON.stringify(company),
  );
  expect(await replaced()).toBeNull();
});
