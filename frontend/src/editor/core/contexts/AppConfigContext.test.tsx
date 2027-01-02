// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { waitFor, renderHook, act, render } from "@testing-library/react";
import {
  AppConfigProvider,
  useAppConfig,
} from "@editor/contexts/AppConfigContext";
import { purviewEnabled, resetPurview } from "@editor/services/purview";
import apiClient from "@editor/services/apiClient";
import { allowConsole, expectConsole } from "@editor/tests/failOnConsole";
import { TestQueryProvider } from "@editor/tests/utils/TestQueryProvider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactNode, useEffect } from "react";
import {
  getPdfAccess,
  rememberPdfAccess,
  clearPdfAccess,
} from "@editor/services/pdfAccessService";

// Mock apiClient
vi.mock("@editor/services/apiClient");

describe("AppConfigContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockReset();
    // Mock window.location.pathname
    Object.defineProperty(window, "location", {
      value: { pathname: "/" },
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <TestQueryProvider>
      <AppConfigProvider>{children}</AppConfigProvider>
    </TestQueryProvider>
  );

  it.each([
    [{ enableLogin: true }, false],
    [{ purviewProtectionEnabled: true }, true],
  ])("turns Purview on only when the server says so: %j", async (data, on) => {
    vi.mocked(apiClient.get).mockResolvedValue({ data });
    const { result, unmount } = renderHook(() => useAppConfig(), { wrapper });
    try {
      await waitFor(() => expect(result.current.config).toEqual(data));
      expect(purviewEnabled()).toBe(on);
    } finally {
      unmount();
      resetPurview();
    }
  });

  it("applies server owner policy to cached access and enforces restrictions after provider teardown", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { honorOwnerPasswords: false },
    });
    const file = new File(["PDF"], "restricted.pdf");
    rememberPdfAccess(file, {
      password: "",
      encrypted: true,
      signed: false,
      ownerAuthenticated: false,
      permissions: 0,
      pageCount: 1,
    });
    const { result, unmount } = renderHook(() => useAppConfig(), { wrapper });
    try {
      await waitFor(() =>
        expect(result.current.config?.honorOwnerPasswords).toBe(false),
      );
      expect(getPdfAccess(file)?.honorOwnerPasswords).toBe(false);
      unmount();
      expect(getPdfAccess(file)?.honorOwnerPasswords).toBe(true);
    } finally {
      unmount();
      clearPdfAccess();
    }
  });

  it("leaves the PDF policy to the outer provider when a nested one comes and goes", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { honorOwnerPasswords: false },
    });
    const file = new File(["PDF"], "restricted.pdf");
    rememberPdfAccess(file, {
      password: "",
      encrypted: true,
      signed: false,
      ownerAuthenticated: false,
      permissions: 0,
      pageCount: 1,
    });
    const otherServer = vi
      .fn()
      .mockResolvedValue({ honorOwnerPasswords: true });
    const nested = (show: boolean) => (
      <TestQueryProvider>
        <AppConfigProvider>
          {/* Its own cache, as the Processor's PortalFrame gives it. */}
          {show && (
            <TestQueryProvider>
              <AppConfigProvider
                fetchConfig={otherServer}
                appliesPdfPolicies={false}
              >
                <span />
              </AppConfigProvider>
            </TestQueryProvider>
          )}
        </AppConfigProvider>
      </TestQueryProvider>
    );
    const { rerender, unmount } = render(nested(true));
    try {
      await waitFor(() =>
        expect(getPdfAccess(file)?.honorOwnerPasswords).toBe(false),
      );
      await waitFor(() => expect(otherServer).toHaveBeenCalled());
      rerender(nested(false));
      expect(getPdfAccess(file)?.honorOwnerPasswords).toBe(false);
    } finally {
      unmount();
      clearPdfAccess();
    }
  });

  it("should fetch and provide app config on non-auth pages", async () => {
    const mockConfig = {
      enableLogin: false,
      appNameNavbar: "Stirling PDF",
      languages: ["en-US", "en-GB"],
    };

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      status: 200,
      data: mockConfig,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    // Initially loading
    expect(result.current.loading).toBe(true);
    expect(result.current.config).toBeNull();

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.config).toEqual(mockConfig);
      expect(result.current.error).toBeNull();
    });

    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/config/app-config", {
      suppressErrorToast: true,
      skipAuthRedirect: true,
    });
  });

  it("should skip fetch on auth pages and use default config", async () => {
    // Mock being on login page
    Object.defineProperty(window, "location", {
      value: { pathname: "/login" },
      writable: true,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.config).toEqual({ enableLogin: true });
    });

    // Should NOT call API on auth pages
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("should handle 401 error gracefully", async () => {
    const mockError = Object.assign(new Error("Unauthorized"), {
      response: { status: 401, data: {} },
    });
    vi.mocked(apiClient.get).mockRejectedValueOnce(mockError);

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.config).toEqual({ enableLogin: true });
      // 401 should be handled gracefully, error may be null or set
    });
  });

  it("should handle network errors", async () => {
    expectConsole.error(/\[AppConfig\] Failed to fetch app config/);
    const errorMessage = "Network error occurred";
    const mockError = new Error(errorMessage);
    // Network errors don't have response property
    // Mock rejection for all retry attempts (default is 3 attempts)
    vi.mocked(apiClient.get)
      .mockRejectedValueOnce(mockError)
      .mockRejectedValueOnce(mockError)
      .mockRejectedValueOnce(mockError);

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.config).toEqual({ enableLogin: true });
      expect(result.current.error).toBe(errorMessage);
    });
  });

  it("should skip fetch on signup page", async () => {
    Object.defineProperty(window, "location", {
      value: { pathname: "/signup" },
      writable: true,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.config).toEqual({ enableLogin: true });
    });

    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("should skip fetch on auth callback page", async () => {
    Object.defineProperty(window, "location", {
      value: { pathname: "/auth/callback" },
      writable: true,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.config).toEqual({ enableLogin: true });
    });

    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("should skip fetch on invite accept page", async () => {
    Object.defineProperty(window, "location", {
      value: { pathname: "/invite/abc123" },
      writable: true,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.config).toEqual({ enableLogin: true });
    });

    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("should refetch config when jwt-available event is triggered", async () => {
    const initialConfig = {
      enableLogin: true,
      appNameNavbar: "Stirling PDF",
    };

    const updatedConfig = {
      enableLogin: true,
      appNameNavbar: "Stirling PDF",
      isAdmin: true,
      enableAnalytics: true,
    };

    // First call returns initial config
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      status: 200,
      data: initialConfig,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.config).toEqual(initialConfig);
    });

    // Setup second call for refetch
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      status: 200,
      data: updatedConfig,
    });

    // Trigger jwt-available event wrapped in act
    await act(async () => {
      window.dispatchEvent(new CustomEvent("jwt-available"));
      // Wait a tick for event handler to run
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => {
      expect(result.current.config).toEqual(updatedConfig);
    });

    expect(apiClient.get).toHaveBeenCalledTimes(2);
  });

  it("fetches when a sign-in in the same commit dispatches jwt-available before the provider listens", async () => {
    // AuthCallback stores the token and dispatches from its mount effect. A
    // child's effect runs before its parent's, so when the callback and the
    // provider commit together the event fires before the provider's listener
    // exists. Missing it left an SSO admin on the default config, without the
    // admin menu entries, until a hard refresh.
    Object.defineProperty(window, "location", {
      value: { pathname: "/auth/callback" },
      writable: true,
    });
    vi.mocked(apiClient.get).mockResolvedValue({
      status: 200,
      data: { enableLogin: true, isAdmin: true },
    });

    let current: ReturnType<typeof useAppConfig> | undefined;
    function SignInOnMount() {
      current = useAppConfig();
      useEffect(() => {
        localStorage.setItem("stirling_jwt", "token");
        window.dispatchEvent(new CustomEvent("jwt-available"));
      }, []);
      return null;
    }

    const { unmount } = render(
      <TestQueryProvider>
        <AppConfigProvider>
          <SignInOnMount />
        </AppConfigProvider>
      </TestQueryProvider>,
    );
    try {
      await waitFor(() => expect(current?.config?.isAdmin).toBe(true));
      expect(current?.configFromServer).toBe(true);
      expect(apiClient.get).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
      localStorage.removeItem("stirling_jwt");
    }
  });

  it("should provide refetch function", async () => {
    const mockConfig = {
      enableLogin: false,
      appNameNavbar: "Test App",
    };

    vi.mocked(apiClient.get).mockResolvedValue({
      status: 200,
      data: mockConfig,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.config).toEqual(mockConfig);
    });

    // Call refetch wrapped in act
    await act(async () => {
      await result.current.refetch();
    });

    expect(apiClient.get).toHaveBeenCalledTimes(2);
  });

  it("asks the source it is given, for the first load and a refetch alike", async () => {
    const remote = { enableLogin: true, appNameNavbar: "Connected server" };
    const fetchConfig = vi.fn().mockResolvedValue(remote);
    const { result } = renderHook(() => useAppConfig(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <TestQueryProvider>
          <AppConfigProvider fetchConfig={fetchConfig}>
            {children}
          </AppConfigProvider>
        </TestQueryProvider>
      ),
    });

    await waitFor(() => expect(result.current.config).toEqual(remote));
    await act(async () => {
      await result.current.refetch();
    });

    expect(fetchConfig).toHaveBeenCalledTimes(2);
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("should not fetch twice without force flag", async () => {
    const mockConfig = {
      enableLogin: false,
    };

    vi.mocked(apiClient.get).mockResolvedValue({
      status: 200,
      data: mockConfig,
    });

    const { result } = renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(result.current.config).toEqual(mockConfig);
    });

    // Should only be called once (no duplicate fetches)
    expect(apiClient.get).toHaveBeenCalledTimes(1);
  });

  it("should handle initial config prop", async () => {
    // apiClient.get isn't mocked here, so the implicit "fetch fails" path
    // exhausts retries and logs. Test only asserts the API was called, so
    // the failure log is incidental.
    allowConsole.error(/\[AppConfig\] Failed to fetch app config/);
    const initialConfig = {
      enableLogin: false,
      appNameNavbar: "Initial App",
    };

    const customWrapper = ({ children }: { children: ReactNode }) => (
      <TestQueryProvider>
        <AppConfigProvider initialConfig={initialConfig}>
          {children}
        </AppConfigProvider>
      </TestQueryProvider>
    );

    const { result } = renderHook(() => useAppConfig(), {
      wrapper: customWrapper,
    });

    // With blocking mode (default), should still fetch even with initial config
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    // Should still make API call
    expect(apiClient.get).toHaveBeenCalled();
  });

  it("fetches on an auth page once a JWT arrives, flipping loading", async () => {
    // Signing in on /login must load the config the first-login password
    // prompt reads. useOnboardingOrchestrator keys its effect on
    // [config?.enableLogin, configLoading] — both primitives — so the config
    // value changing is not enough. loading has to go true then false, or the
    // prompt never opens.
    Object.defineProperty(window, "location", {
      value: { pathname: "/login" },
      writable: true,
    });
    let resolveFetch: (value: unknown) => void = () => {};
    vi.mocked(apiClient.get).mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );

    const { result } = renderHook(() => useAppConfig(), { wrapper });
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);

    await act(async () => {
      window.dispatchEvent(new CustomEvent("jwt-available"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => expect(result.current.loading).toBe(true));

    await act(async () => {
      resolveFetch({ status: 200, data: { enableLogin: true, isAdmin: true } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.config).toEqual({
      enableLogin: true,
      isAdmin: true,
    });
  });

  it("flips loading after sign-in even when a pre-login 401 already cached a config", async () => {
    // The live sequence: the app loads on "/" while logged out, app-config 401s
    // and resolves to the login-enabled default, then the user signs in on
    // /login. That cached default means isPending is already false, so loading
    // has to track isFetching or useOnboardingOrchestrator — whose effect deps
    // are [config?.enableLogin, configLoading], both unchanged here — never
    // re-runs, and the first-login password prompt never opens.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const sharedWrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <AppConfigProvider>{children}</AppConfigProvider>
      </QueryClientProvider>
    );

    // Logged out on a non-auth page: 401 → default config, cached.
    vi.mocked(apiClient.get).mockRejectedValueOnce(
      Object.assign(new Error("Unauthorized"), {
        response: { status: 401, data: {} },
      }),
    );
    const loggedOut = renderHook(() => useAppConfig(), {
      wrapper: sharedWrapper,
    });
    await waitFor(() =>
      expect(loggedOut.result.current.config).toEqual({ enableLogin: true }),
    );
    expect(loggedOut.result.current.loading).toBe(false);
    loggedOut.unmount();

    // Now on /login, with that default still cached.
    Object.defineProperty(window, "location", {
      value: { pathname: "/login" },
      writable: true,
    });
    let resolveFetch: (value: unknown) => void = () => {};
    vi.mocked(apiClient.get).mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );

    const { result } = renderHook(() => useAppConfig(), {
      wrapper: sharedWrapper,
    });
    expect(result.current.loading).toBe(false);

    await act(async () => {
      window.dispatchEvent(new CustomEvent("jwt-available"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => expect(result.current.loading).toBe(true));

    await act(async () => {
      resolveFetch({
        status: 200,
        data: { enableLogin: true, isAdmin: true },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.config).toEqual({
      enableLogin: true,
      isAdmin: true,
    });
  });

  it("serves a remounted provider from cache", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      status: 200,
      data: { enableLogin: false },
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const sharedWrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <AppConfigProvider>{children}</AppConfigProvider>
      </QueryClientProvider>
    );

    const first = renderHook(() => useAppConfig(), { wrapper: sharedWrapper });
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    first.unmount();

    const second = renderHook(() => useAppConfig(), { wrapper: sharedWrapper });
    // Cached, so no loading flash and no second request.
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.config).toEqual({ enableLogin: false });
    expect(apiClient.get).toHaveBeenCalledTimes(1);
  });

  it("honours maxRetries for network failures", async () => {
    expectConsole.error(/\[AppConfig\] Failed to fetch app config/);
    vi.mocked(apiClient.get).mockRejectedValue(new Error("boom"));

    const retryWrapper = ({ children }: { children: ReactNode }) => (
      <TestQueryProvider>
        <AppConfigProvider retryOptions={{ maxRetries: 2, initialDelay: 1 }}>
          {children}
        </AppConfigProvider>
      </TestQueryProvider>
    );

    const { result } = renderHook(() => useAppConfig(), {
      wrapper: retryWrapper,
    });

    await waitFor(() => expect(result.current.error).toBe("boom"));
    expect(apiClient.get).toHaveBeenCalledTimes(3);
  });

  it("does not retry a 4xx", async () => {
    expectConsole.error(/\[AppConfig\] Failed to fetch app config/);
    vi.mocked(apiClient.get).mockRejectedValue(
      Object.assign(new Error("nope"), { response: { status: 403, data: {} } }),
    );

    const retryWrapper = ({ children }: { children: ReactNode }) => (
      <TestQueryProvider>
        <AppConfigProvider retryOptions={{ maxRetries: 5, initialDelay: 1 }}>
          {children}
        </AppConfigProvider>
      </TestQueryProvider>
    );

    const { result } = renderHook(() => useAppConfig(), {
      wrapper: retryWrapper,
    });

    await waitFor(() => expect(result.current.error).toBe("nope"));
    expect(apiClient.get).toHaveBeenCalledTimes(1);
  });

  it("stays loading when autoFetch is off and nothing seeds a config", async () => {
    // Unresolved, not in-flight. Matches the pre-migration provider, which
    // seeded loading from !hasResolvedConfig and never cleared it without a
    // fetch. Reporting false here would tell consumers a null config is final.
    const offWrapper = ({ children }: { children: ReactNode }) => (
      <TestQueryProvider>
        <AppConfigProvider autoFetch={false}>{children}</AppConfigProvider>
      </TestQueryProvider>
    );

    const { result } = renderHook(() => useAppConfig(), {
      wrapper: offWrapper,
    });

    expect(result.current.loading).toBe(true);
    expect(result.current.config).toBeNull();
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("does not fetch when autoFetch is off", async () => {
    const offWrapper = ({ children }: { children: ReactNode }) => (
      <TestQueryProvider>
        <AppConfigProvider
          initialConfig={{ enableLogin: false }}
          bootstrapMode="non-blocking"
          autoFetch={false}
        >
          {children}
        </AppConfigProvider>
      </TestQueryProvider>
    );

    const { result } = renderHook(() => useAppConfig(), {
      wrapper: offWrapper,
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.config).toEqual({ enableLogin: false });
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("should use suppressErrorToast for all config requests", async () => {
    const mockConfig = { enableLogin: true };

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      status: 200,
      data: mockConfig,
    });

    renderHook(() => useAppConfig(), { wrapper });

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith("/api/v1/config/app-config", {
        suppressErrorToast: true,
        skipAuthRedirect: true,
      });
    });
  });
});
