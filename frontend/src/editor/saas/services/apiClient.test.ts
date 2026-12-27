// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import type { Session, AuthError } from "@supabase/supabase-js";
import { supabase } from "@editor/auth/supabase";
import { expectConsole } from "@editor/tests/failOnConsole";

// Mock supabase
vi.mock("@editor/auth/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      refreshSession: vi.fn(),
    },
  },
}));

// Stub apiClient's heavy UI/util deps so importing it stays cheap. None are
// exercised here (toast, plan settings and handleHttpError paths aren't hit),
// and re-importing the real toast graph per test made these tests time out.
vi.mock("@editor/components/toast", () => ({ alert: vi.fn() }));
vi.mock("@editor/utils/appSettings", () => ({ openPlanSettings: vi.fn() }));
vi.mock("@editor/services/httpErrorHandler", () => ({
  handleHttpError: vi.fn().mockResolvedValue(undefined),
}));

describe("apiClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset modules to get fresh instance of apiClient
    vi.resetModules();
  });

  it.each([0, 65_536])(
    "reports bounded SSO download errors without replacing the rejected Blob (padding %i)",
    async (padding) => {
      expectConsole.error(/\[API Client\] HTTP Error/);
      const { default: apiClient } = await import("@editor/services/apiClient");
      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: null },
        error: null,
      });
      const assign = vi.fn();
      const data = new NodeBlob([
        '{"code":"COMPANY_SSO_REQUIRED"}',
        " ".repeat(padding),
      ]);
      const error = { response: { status: 403, data } };
      apiClient.defaults.adapter = () => Promise.reject(error);
      vi.stubGlobal("Blob", NodeBlob);
      vi.stubGlobal("location", { assign });
      try {
        await expect(
          apiClient.get("/api/v1/test", { responseType: "blob" }),
        ).rejects.toBe(error);
        expect(error.response.data).toBe(data);
        if (padding) expect(assign).not.toHaveBeenCalled();
        else expect(assign).toHaveBeenCalledWith("/company-sso");
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("should add JWT token to request headers when session exists", async () => {
    const mockToken = "test-jwt-token-12345";
    const mockSession = {
      access_token: mockToken,
      refresh_token: "refresh-token",
      expires_in: 3600,
      token_type: "bearer",
      user: { id: "user-123" },
    } as unknown as Session;

    // Mock getSession to return a session with token
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });

    // Import apiClient after mocking
    const { default: apiClient } = await import("@editor/services/apiClient");

    // Create a mock adapter to intercept the request
    const mockAdapter = vi.fn((config) => {
      // Verify the Authorization header is set correctly
      expect(config.headers.Authorization).toBe(`Bearer ${mockToken}`);
      return Promise.resolve({
        data: { success: true },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      });
    });

    // Replace the adapter
    apiClient.defaults.adapter = mockAdapter;

    // Make a test request
    await apiClient.get("/api/v1/test");

    // Verify the request was made with the token
    expect(mockAdapter).toHaveBeenCalled();
    expect(supabase.auth.getSession).toHaveBeenCalled();
  });

  it("should handle requests when no session exists", async () => {
    // Mock getSession to return no session
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });

    // Import apiClient after mocking
    const { default: apiClient } = await import("@editor/services/apiClient");

    // Create a mock adapter to intercept the request
    const mockAdapter = vi.fn((config) => {
      // Verify no Authorization header is set
      expect(config.headers.Authorization).toBeUndefined();
      return Promise.resolve({
        data: { success: true },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      });
    });

    // Replace the adapter
    apiClient.defaults.adapter = mockAdapter;

    // Make a test request
    await apiClient.get("/api/v1/test");

    // Verify the request was made without a token
    expect(mockAdapter).toHaveBeenCalled();
    expect(supabase.auth.getSession).toHaveBeenCalled();
  });

  it("should refresh token on 401 response", async () => {
    const oldToken = "old-token";
    const newToken = "new-refreshed-token";

    const oldSession = {
      access_token: oldToken,
      refresh_token: "refresh-token",
      expires_in: 3600,
      token_type: "bearer",
      user: { id: "user-123" },
    } as unknown as Session;

    const newSession = {
      access_token: newToken,
      refresh_token: "new-refresh-token",
      expires_in: 3600,
      token_type: "bearer",
      user: { id: "user-123" },
    } as unknown as Session;

    // Mock initial session for first request
    let getSessionCallCount = 0;
    vi.mocked(supabase.auth.getSession).mockImplementation(async () => {
      getSessionCallCount++;
      // First call returns old session, subsequent calls return new session
      if (getSessionCallCount === 1) {
        return { data: { session: oldSession }, error: null };
      }
      return { data: { session: newSession }, error: null };
    });

    // Mock refresh to return new session
    vi.mocked(supabase.auth.refreshSession).mockResolvedValue({
      data: { user: null, session: newSession },
      error: null,
    });

    // Import apiClient after mocking
    const { default: apiClient } = await import("@editor/services/apiClient");

    let requestCount = 0;
    const mockAdapter = vi.fn((config) => {
      requestCount++;

      // First request returns 401
      if (requestCount === 1) {
        // Verify first request has old token
        expect(config.headers.Authorization).toBe(`Bearer ${oldToken}`);
        const error = Object.assign(new Error("Unauthorized"), {
          response: { status: 401, data: { error: "Unauthorized" } },
          config,
        });
        return Promise.reject(error);
      }

      // Second request (after refresh) should have new token
      // The interceptor will call getSession again, which now returns the new session
      expect(config.headers.Authorization).toBe(`Bearer ${newToken}`);
      return Promise.resolve({
        data: { success: true },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      });
    });

    // Replace the adapter
    apiClient.defaults.adapter = mockAdapter;

    // Make a test request that will trigger 401 and retry
    const response = await apiClient.get("/api/v1/test");

    // Verify the token was refreshed and request retried
    expect(response.data).toEqual({ success: true });
    expect(supabase.auth.refreshSession).toHaveBeenCalled();
    expect(mockAdapter).toHaveBeenCalledTimes(2);
    expect(getSessionCallCount).toBe(3); // Called for initial request, for checking if refresh is possible, and for retry
  });

  it("should handle refresh token failure", async () => {
    expectConsole.error(/\[API Client\] Token refresh failed/);
    const oldToken = "old-token";

    const oldSession = {
      access_token: oldToken,
      user: { id: "user-123" },
    };

    // Mock initial session
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: oldSession as unknown as Session },
      error: null,
    });
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: oldSession as unknown as Session },
      error: null,
    });

    // Mock refresh to fail
    vi.mocked(supabase.auth.refreshSession).mockResolvedValue({
      data: { user: null, session: null },
      error: {
        name: "AuthError",
        message: "Refresh failed",
        status: 400,
        code: "auth_error",
      } as unknown as AuthError,
    });

    // Import apiClient after mocking
    const { default: apiClient } = await import("@editor/services/apiClient");

    // On /editor when the session dies: the return path must ride along so the
    // login screen sends the user back here, not to the default landing.
    Object.defineProperty(window, "location", {
      writable: true,
      value: { href: "", pathname: "/editor", search: "" },
    });

    const mockAdapter = vi.fn((config) => {
      // Always return 401 to trigger refresh
      const error = Object.assign(new Error("Unauthorized"), {
        response: { status: 401, data: { error: "Unauthorized" } },
        config,
      });
      return Promise.reject(error);
    });

    // Replace the adapter
    apiClient.defaults.adapter = mockAdapter;

    // Make a test request that will trigger 401
    try {
      await apiClient.get("/api/v1/test");
      // Should not reach here
      expect(true).toBe(false);
    } catch (_) {
      // Verify refresh was attempted
      expect(supabase.auth.refreshSession).toHaveBeenCalled();
      // Verify redirect to login carries the return path
      expect(window.location.href).toBe("/login?next=%2Feditor");
    }
  });

  it("does not redirect (or loop) when already on the login page", async () => {
    expectConsole.error(/\[API Client\] Token refresh failed/);
    const oldSession = { access_token: "old", user: { id: "user-123" } };
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: oldSession as unknown as Session },
      error: null,
    });
    vi.mocked(supabase.auth.refreshSession).mockResolvedValue({
      data: { user: null, session: null },
      error: {
        name: "AuthError",
        message: "Refresh failed",
        status: 400,
        code: "auth_error",
      } as unknown as AuthError,
    });

    const { default: apiClient } = await import("@editor/services/apiClient");

    Object.defineProperty(window, "location", {
      writable: true,
      value: { href: "", pathname: "/login", search: "?next=%2Feditor" },
    });

    apiClient.defaults.adapter = vi.fn((config) =>
      Promise.reject(
        Object.assign(new Error("Unauthorized"), {
          response: { status: 401, data: { error: "Unauthorized" } },
          config,
        }),
      ),
    );

    try {
      await apiClient.get("/api/v1/test");
      expect(true).toBe(false);
    } catch (_) {
      // Left untouched: no second redirect off the login page.
      expect(window.location.href).toBe("");
    }
  });
});
