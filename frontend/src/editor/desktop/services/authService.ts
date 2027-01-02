import { invoke, isTauri } from "@tauri-apps/api/core";
import { generateId } from "@editor/utils/generateId";
import { listen } from "@tauri-apps/api/event";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { connectionModeService } from "@editor/services/connectionModeService";
import { tauriBackendService } from "@editor/services/tauriBackendService";
import axios from "axios";
import tauriHttpClient from "@editor/services/tauriHttpClient";
import {
  DESKTOP_DEEP_LINK_CALLBACK,
  STIRLING_SAAS_BACKEND_API_URL,
  STIRLING_SAAS_URL,
  SUPABASE_KEY,
} from "@editor/constants/connection";

export interface UserInfo {
  username: string;
  email?: string;
}

export class AuthServiceError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

interface LoginResponse {
  token: string;
  username: string;
  email: string | null;
  refresh_token: string | null;
}

interface OAuthCallbackResult {
  access_token: string;
  refresh_token: string | null;
  expires_in: number | null;
}

/** The company connection last signed in with, and its identity provider. */
const COMPANY_SSO_PROVIDER_KEY = "stirling-company-sso-provider";

export type AuthStatus =
  | "authenticated"
  | "unauthenticated"
  | "refreshing"
  | "oauth_pending";

export class AuthService {
  private static instance: AuthService;
  private authStatus: AuthStatus = "unauthenticated";
  private userInfo: UserInfo | null = null;
  private cachedToken: string | null = null;
  private verifiedManagedSession: {
    mode: "saas" | "selfhosted";
    serverUrl: string;
    token: string;
  } | null = null;
  private lastTokenSaveTime: number = 0;
  private authListeners = new Set<
    (status: AuthStatus, userInfo: UserInfo | null) => void
  >();
  private refreshPromise: Promise<boolean> | null = null;
  /** Bumped when a refresh is abandoned, so its late writes can be ignored. */
  private refreshEpoch = 0;

  /** A keyring read blocks on an OS prompt that may never be answered, so every wait on one is
   *  bounded. Long enough that a user still reading the prompt is not cut off mid-decision. */
  private static readonly KEYRING_TIMEOUT_MS = 20_000;

  /** Axios waits forever by default; leave time for failure handling before the outer bound. */
  private static readonly REFRESH_REQUEST_TIMEOUT_MS = 15_000;
  private selfHostedDeepLinkFlowActive = false;

  static getInstance(): AuthService {
    if (!AuthService.instance) {
      AuthService.instance = new AuthService();
    }
    return AuthService.instance;
  }

  /**
   * Save token to all storage locations and notify listeners
   */
  private async saveTokenEverywhere(
    token: string,
    refreshToken?: string | null,
    emitJwtAvailable = true,
  ): Promise<void> {
    // Validate token before caching
    if (!token || token.trim().length === 0) {
      console.warn(
        "[Desktop AuthService] Attempted to save invalid/empty token",
      );
      throw new Error("Invalid token");
    }

    // Save access token to Tauri secure store (primary)
    try {
      await invoke("save_auth_token", { token });
    } catch (error) {
      console.error(
        "[Desktop AuthService] Failed to save token to Tauri store:",
        error,
      );
      // Don't throw - we can still use localStorage
    }

    // Sync to localStorage for web layer (fallback)
    try {
      localStorage.setItem("stirling_jwt", token);
    } catch (error) {
      console.error(
        "[Desktop AuthService] Failed to save token to localStorage:",
        error,
      );
    }

    // Cache the valid token in memory
    this.cachedToken = token;
    this.lastTokenSaveTime = Date.now();

    // Save refresh token if provided (keyring with Tauri Store fallback)
    if (refreshToken) {
      try {
        await invoke("save_refresh_token", { token: refreshToken });
        // Only remove from localStorage after successful save
        localStorage.removeItem("stirling_refresh_token");
      } catch (error) {
        console.error(
          "[Desktop AuthService] Failed to save refresh token:",
          error,
        );
      }
    }

    if (emitJwtAvailable) {
      // Notify other parts of the system when a brand-new auth session is established.
      window.dispatchEvent(new CustomEvent("jwt-available"));
    }
  }

  /**
   * Get token from any available source (Tauri store or localStorage)
   */
  private async getTokenFromAnySource(): Promise<string | null> {
    // Try Tauri store first
    try {
      const token = await this.bounded(
        invoke<string | null>("get_auth_token"),
        () => {
          console.warn(
            "[Desktop AuthService] Token read timed out; falling back to local storage",
          );
          return null;
        },
      );
      if (token) {
        return token;
      }
    } catch (error) {
      console.error(
        "[Desktop AuthService] Failed to read from Tauri store:",
        error,
      );
    }

    // Fallback to localStorage
    return localStorage.getItem("stirling_jwt");
  }

  /**
   * Get refresh token from secure storage (keyring or Tauri Store fallback)
   */
  private async getRefreshToken(): Promise<string | null> {
    return await invoke<string | null>("get_refresh_token");
  }

  /**
   * Clear token from all storage locations
   */
  private async clearTokenEverywhere(): Promise<void> {
    this.verifiedManagedSession = null;
    // Invalidate cache
    this.cachedToken = null;

    // Best effort: clear Tauri keyring (both access and refresh tokens)
    try {
      await invoke("clear_auth_token");
    } catch (error) {
      console.warn(
        "[Desktop AuthService] Failed to clear Tauri keyring access token",
        error,
      );
    }

    try {
      await invoke("clear_refresh_token");
    } catch (error) {
      console.warn(
        "[Desktop AuthService] Failed to clear Tauri keyring refresh token",
        error,
      );
    }

    // Best effort: clear web storage
    try {
      localStorage.removeItem("stirling_jwt");
      localStorage.removeItem("stirling_refresh_token");
    } catch (error) {
      console.warn(
        "[Desktop AuthService] Failed to clear localStorage tokens",
        error,
      );
    }
  }

  /**
   * Local clear only (no backend calls) to reset auth state in desktop contexts
   */
  async localClearAuth(): Promise<void> {
    await this.clearTokenEverywhere().catch(() => {});
    try {
      await invoke("clear_user_info");
    } catch (err) {
      console.warn("[Desktop AuthService] Failed to clear user info", err);
    }
    this.setAuthStatus("unauthenticated", null);
  }

  subscribeToAuth(
    listener: (status: AuthStatus, userInfo: UserInfo | null) => void,
  ): () => void {
    this.authListeners.add(listener);
    // Immediately notify new listener of current state
    listener(this.authStatus, this.userInfo);
    return () => {
      this.authListeners.delete(listener);
    };
  }

  /** Synchronous session state for caches that must disappear immediately on sign-out. */
  getAuthStatus(): AuthStatus {
    return this.authStatus;
  }

  isSelfHostedDeepLinkFlowActive(): boolean {
    return this.selfHostedDeepLinkFlowActive;
  }

  private notifyListeners() {
    this.authListeners.forEach((listener) =>
      listener(this.authStatus, this.userInfo),
    );
  }

  private setAuthStatus(status: AuthStatus, userInfo: UserInfo | null = null) {
    if (status === "unauthenticated") this.verifiedManagedSession = null;
    this.authStatus = status;
    this.userInfo = userInfo;
    this.notifyListeners();
  }

  /**
   * Dev-only: treat any stored JWT as expired so cold start and auth checks mimic
   * "access token dead" (local fallback + sign-in nudge) without editing storage by hand.
   * Enable with VITE_DEV_SIMULATE_EXPIRED_JWT=true in .env.desktop — only works in dev builds.
   */
  private shouldSimulateExpiredJwt(): boolean {
    // Stop simulating once the user has freshly authenticated in this session
    // (e.g. after completing re-auth via the sign-in modal). This prevents the
    // simulation from looping: expired → modal → re-auth → expired → modal…
    if (this.authStatus === "authenticated") return false;
    return (
      import.meta.env.DEV &&
      String(
        import.meta.env.VITE_DEV_SIMULATE_EXPIRED_JWT ?? "",
      ).toLowerCase() === "true"
    );
  }

  async completeSupabaseSession(
    accessToken: string,
    serverUrl: string,
  ): Promise<UserInfo> {
    if (!accessToken || !accessToken.trim()) {
      throw new Error("Invalid access token");
    }
    await this.assertCompanySsoNotRequired();
    if (!SUPABASE_KEY) {
      throw new Error(
        "VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY is not configured",
      );
    }

    await this.saveTokenEverywhere(accessToken);

    const userInfo = await this.fetchSupabaseUserInfo(serverUrl, accessToken);

    await invoke("save_user_info", {
      username: userInfo.username,
      email: userInfo.email || null,
    });

    this.setAuthStatus("authenticated", userInfo);
    return userInfo;
  }

  async signUpSaas(email: string, password: string): Promise<void> {
    await this.assertCompanySsoNotRequired();
    if (!STIRLING_SAAS_URL) {
      throw new Error("VITE_SAAS_SERVER_URL is not configured");
    }
    if (!SUPABASE_KEY) {
      throw new Error(
        "VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY is not configured",
      );
    }

    const redirectParam = encodeURIComponent(DESKTOP_DEEP_LINK_CALLBACK);
    const signupUrl = `${STIRLING_SAAS_URL.replace(/\/$/, "")}/auth/v1/signup?redirect_to=${redirectParam}`;

    try {
      const response = await axios.post(
        signupUrl,
        { email, password, email_redirect_to: DESKTOP_DEEP_LINK_CALLBACK },
        {
          headers: {
            "Content-Type": "application/json;charset=UTF-8",
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
          },
        },
      );

      if (response.status >= 400) {
        throw new Error("Sign up failed");
      }
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const message =
          error.response?.data?.error_description ||
          error.response?.data?.msg ||
          error.response?.data?.message ||
          error.message;
        throw new Error(message || "Sign up failed", { cause: error });
      }
      throw error instanceof Error
        ? error
        : new Error("Sign up failed", { cause: error });
    }
  }

  async login(
    serverUrl: string,
    username: string,
    password: string,
    mfaCode?: string,
  ): Promise<UserInfo> {
    await this.assertCompanySsoNotRequired();
    if (serverUrl !== STIRLING_SAAS_URL) {
      await connectionModeService.assertSelfHostedAllowed(serverUrl);
    }
    try {
      // Validate SaaS configuration if connecting to SaaS
      if (serverUrl === STIRLING_SAAS_URL) {
        if (!STIRLING_SAAS_URL) {
          throw new Error("VITE_SAAS_SERVER_URL is not configured");
        }
        if (!SUPABASE_KEY) {
          throw new Error(
            "VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY is not configured",
          );
        }
      }

      // Call Rust login command (bypasses CORS)
      const response = await invoke<LoginResponse>("login", {
        serverUrl,
        username,
        password,
        mfaCode,
        supabaseKey: SUPABASE_KEY,
        saasServerUrl: STIRLING_SAAS_URL,
      });

      const {
        token,
        username: returnedUsername,
        email,
        refresh_token: refreshToken,
      } = response;

      // Save token to all storage locations. Supabase (SaaS) logins include a
      // refresh token so the short-lived access token can be renewed; self-hosted
      // logins return null here and refresh via the current access token instead.
      try {
        await this.saveTokenEverywhere(token, refreshToken);
      } catch (error) {
        console.error("[Desktop AuthService] Failed to save token:", error);
        throw new Error("Failed to save authentication token", {
          cause: error,
        });
      }

      // Save user info to store
      await invoke("save_user_info", {
        username: returnedUsername || username,
        email,
      });

      const userInfo: UserInfo = {
        username: returnedUsername || username,
        email: email || undefined,
      };

      this.setAuthStatus("authenticated", userInfo);

      return userInfo;
    } catch (error) {
      console.error("[Desktop AuthService] Login failed:", error);

      // Provide more detailed error messages based on the error type
      if (error instanceof Error || typeof error === "string") {
        const rawMessage = typeof error === "string" ? error : error.message;
        const errMsg = rawMessage.toLowerCase();

        if (errMsg.includes("mfa_required")) {
          this.setAuthStatus("unauthenticated", null);
          throw new AuthServiceError(
            "Two-factor code required.",
            "mfa_required",
          );
        }

        if (errMsg.includes("invalid_mfa_code")) {
          this.setAuthStatus("unauthenticated", null);
          throw new AuthServiceError(
            "Invalid two-factor code.",
            "invalid_mfa_code",
          );
        }

        // Authentication errors
        if (
          errMsg.includes("401") ||
          errMsg.includes("unauthorized") ||
          errMsg.includes("invalid credentials")
        ) {
          this.setAuthStatus("unauthenticated", null);
          throw new Error(
            "Invalid username or password. Please check your credentials and try again.",
            {
              cause: error,
            },
          );
        }
        // Server not found or unreachable
        else if (
          errMsg.includes("connection refused") ||
          errMsg.includes("econnrefused")
        ) {
          this.setAuthStatus("unauthenticated", null);
          throw new Error(
            "Cannot connect to server. Please check the server URL and ensure the server is running.",
            {
              cause: error,
            },
          );
        }
        // Timeout
        else if (errMsg.includes("timeout") || errMsg.includes("timed out")) {
          this.setAuthStatus("unauthenticated", null);
          throw new Error(
            "Login request timed out. Please check your network connection and try again.",
            {
              cause: error,
            },
          );
        }
        // DNS failure
        else if (
          errMsg.includes("getaddrinfo") ||
          errMsg.includes("dns") ||
          errMsg.includes("not found") ||
          errMsg.includes("enotfound")
        ) {
          this.setAuthStatus("unauthenticated", null);
          throw new Error(
            "Cannot resolve server address. Please check the server URL is correct.",
            { cause: error },
          );
        }
        // SSL/TLS errors
        else if (
          errMsg.includes("ssl") ||
          errMsg.includes("tls") ||
          errMsg.includes("certificate") ||
          errMsg.includes("cert")
        ) {
          this.setAuthStatus("unauthenticated", null);
          throw new Error(
            "SSL/TLS certificate error. Server may have an invalid or self-signed certificate.",
            {
              cause: error,
            },
          );
        }
        // 404 - endpoint not found
        else if (errMsg.includes("404") || errMsg.includes("not found")) {
          this.setAuthStatus("unauthenticated", null);
          throw new Error(
            "Login endpoint not found. Please ensure you are connecting to a valid Stirling PDF server.",
            {
              cause: error,
            },
          );
        }
        // 403 - security disabled
        else if (errMsg.includes("403") || errMsg.includes("forbidden")) {
          this.setAuthStatus("unauthenticated", null);
          throw new Error(
            "Login is not enabled on this server. Please enable security mode (DOCKER_ENABLE_SECURITY=true).",
            {
              cause: error,
            },
          );
        }
      }

      // Generic error fallback
      this.setAuthStatus("unauthenticated", null);
      throw error;
    }
  }

  /**
   * Public method to save token to all storage locations
   * Called by springAuthClient after token refresh to sync Tauri store
   */
  async saveToken(token: string): Promise<void> {
    await this.saveTokenEverywhere(token, undefined, false);
  }

  async logout(): Promise<void> {
    try {
      // Best-effort backend logout so any server-side session/cookies are cleared
      try {
        const currentConfig = await connectionModeService
          .getCurrentConfig()
          .catch(() => null);
        const serverUrl = currentConfig?.server_config?.url;
        const token = await this.getAuthToken();

        if (serverUrl && token) {
          const base = serverUrl.replace(/\/+$/, "");
          const headers: Record<string, string> = {
            Authorization: `Bearer ${token}`,
          };

          // Treat 401/403 as benign (session already expired)
          const safePost = async (url: string) => {
            try {
              const resp = await axios.post(url, null, {
                headers,
                withCredentials: true,
                validateStatus: () => true, // handle status manually
              });
              if (resp.status >= 400 && ![401, 403].includes(resp.status)) {
                console.warn(
                  `[Desktop AuthService] Logout call to ${url} failed: ${resp.status}`,
                );
              }
            } catch (err) {
              console.warn(
                `[Desktop AuthService] Backend logout failed via ${url}`,
                err,
              );
            }
          };

          await safePost(`${base}/api/v1/auth/logout`);

          // Also attempt framework logout endpoint to clear cookies/sessions
          await safePost(`${base}/logout`);
        }
      } catch (err) {
        console.warn(
          "[Desktop AuthService] Failed to call backend logout endpoint",
          err,
        );
      }

      // Clear token from all storage locations
      await this.clearTokenEverywhere();

      // Clear user info from Tauri store
      await invoke("clear_user_info");

      this.setAuthStatus("unauthenticated", null);
    } catch (error) {
      console.error("Error during logout:", error);
      // Still set status to unauthenticated even if clear fails
      this.setAuthStatus("unauthenticated", null);
      // Still try to clear token
      await this.clearTokenEverywhere().catch(() => {});
    }
  }

  async getAuthToken(): Promise<string | null> {
    try {
      // Check cached token validity before returning
      if (this.cachedToken) {
        // Use minimal leeway (5s) for cache validation to avoid excessive invalidation
        // Health checks run every 5s, so 30s leeway would cause 5-6 unnecessary cache clears
        // The 30s leeway is used elsewhere for proactive refresh before user operations
        if (this.isTokenExpiringSoon(this.cachedToken, 5)) {
          console.warn(
            "[Desktop AuthService] ⚠️ Cached token is expired or expiring soon, invalidating cache",
          );
          this.cachedToken = null;
          // Fall through to fetch from storage
        } else {
          console.debug("[Desktop AuthService] ✅ Returning cached token");
          return this.cachedToken;
        }
      }

      console.debug(
        "[Desktop AuthService] Cache miss, fetching from storage...",
      );
      const token = await this.getTokenFromAnySource();

      // Cache token if found (backend will validate expiry)
      if (token && token.trim().length > 0) {
        if (this.shouldSimulateExpiredJwt()) {
          console.warn(
            "[Desktop AuthService] DEV: VITE_DEV_SIMULATE_EXPIRED_JWT — ignoring stored access token (simulates expiry)",
          );
          return null;
        }
        this.cachedToken = token;
        console.log(
          "[Desktop AuthService] ✅ Token cached in memory after retrieval",
        );
        return token;
      }
      return null;
    } catch (error) {
      console.error("[Desktop AuthService] Failed to get auth token:", error);
      return null;
    }
  }

  async isAuthenticated(): Promise<boolean> {
    const token = await this.getAuthToken();
    return token !== null;
  }

  /** Managed access requires an unexpired session verified by the selected server, including its authenticated refresh responses. */
  async hasManagedSession(): Promise<boolean> {
    const config = await connectionModeService.getCurrentConfig();
    if (
      config.mode === "local" ||
      (config.cloud_only && config.mode !== "saas")
    )
      return false;
    const serverUrl =
      config.mode === "saas" ? STIRLING_SAAS_URL : config.server_config?.url;
    if (!serverUrl) return false;
    let token = await this.getAuthToken();
    if (!token) return false;
    if (this.isTokenExpiringSoon(token, 0)) {
      const refreshed =
        config.mode === "saas"
          ? await this.refreshSupabaseToken(serverUrl)
          : await this.refreshToken(serverUrl);
      if (!refreshed) return false;
      token = await this.getAuthToken();
    }
    if (!token || this.isTokenExpiringSoon(token, 0)) return false;
    if (
      config.company_sso_connection &&
      !this.isCompanySession(token, config.company_sso_connection)
    )
      return false;
    if (
      this.verifiedManagedSession?.mode === config.mode &&
      this.verifiedManagedSession?.serverUrl === serverUrl &&
      this.verifiedManagedSession.token === token
    )
      return true;
    try {
      const response = await axios.get(
        config.mode === "saas"
          ? `${serverUrl}/auth/v1/user`
          : `${serverUrl.replace(/\/+$/, "")}/api/v1/auth/me`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            ...(config.mode === "saas" ? { apikey: SUPABASE_KEY } : {}),
          },
          timeout: 15000,
        },
      );
      const user = response.data?.user ?? response.data;
      const authenticated =
        config.mode === "saas"
          ? !!user?.id && user.is_anonymous !== true
          : !!user?.username && user.username !== "anonymousUser";
      if (
        !authenticated ||
        token !== (await this.getAuthToken()) ||
        this.isTokenExpiringSoon(token, 0)
      ) {
        this.verifiedManagedSession = null;
        return false;
      }
      this.verifiedManagedSession = { mode: config.mode, serverUrl, token };
      return true;
    } catch {
      this.verifiedManagedSession = null;
      return false;
    }
  }

  private async saveRefreshedToken(
    mode: "saas" | "selfhosted",
    serverUrl: string,
    previousToken: string | null,
    token: string,
    refreshToken?: string | null,
  ): Promise<void> {
    const verified = this.verifiedManagedSession;
    await this.saveTokenEverywhere(token, refreshToken, false);
    // Only an authenticated refresh of this verified session can extend offline access.
    if (
      verified &&
      this.verifiedManagedSession === verified &&
      verified.mode === mode &&
      verified.serverUrl === serverUrl &&
      verified.token === previousToken
    ) {
      this.verifiedManagedSession = { mode, serverUrl, token };
    }
  }

  private async handleRefreshFailure(error: unknown): Promise<void> {
    const token = await this.getAuthToken();
    if (
      axios.isAxiosError(error) &&
      (!error.response ||
        error.response.status >= 500 ||
        error.response.status === 408 ||
        error.response.status === 429) &&
      token &&
      !this.isTokenExpiringSoon(token, 0)
    ) {
      this.setAuthStatus("authenticated", this.userInfo);
      return;
    }
    await this.logout();
  }

  async getUserInfo(): Promise<UserInfo | null> {
    if (this.userInfo) {
      console.log(
        "[Desktop AuthService] Using cached user info:",
        this.userInfo.username,
      );
      return this.userInfo;
    }

    try {
      console.log("[Desktop AuthService] Retrieving user info from store...");
      const userInfo = await invoke<UserInfo | null>("get_user_info");
      if (userInfo) {
        console.log(
          "[Desktop AuthService] User info found:",
          userInfo.username,
        );
        this.userInfo = userInfo;
      } else {
        console.log("[Desktop AuthService] No user info in store");
      }
      return userInfo;
    } catch (error) {
      console.error(
        "[Desktop AuthService] Failed to get user info from store:",
        error,
      );
      return null;
    }
  }

  private async bounded<T>(work: Promise<T>, onTimeout: () => T): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<T>((resolve) => {
      timer = setTimeout(
        () => resolve(onTimeout()),
        AuthService.KEYRING_TIMEOUT_MS,
      );
    });
    try {
      return await Promise.race([work, expired]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Settle as a failed refresh rather than hanging; the caller then re-authenticates. */
  private async boundedRefresh(
    refresh: (signal: AbortSignal) => Promise<boolean>,
  ): Promise<boolean> {
    const controller = new AbortController();
    return this.bounded(refresh(controller.signal), () => {
      console.warn(
        "[Desktop AuthService] Refresh timed out; treating the session as signed out",
      );
      this.refreshEpoch += 1;
      controller.abort();
      this.setAuthStatus("unauthenticated", null);
      return false;
    });
  }

  async awaitRefreshIfInProgress(): Promise<boolean> {
    if (!this.refreshPromise) {
      return false;
    }
    try {
      console.debug(
        "[Desktop AuthService] Waiting for in-flight refresh to complete",
      );
      return await this.refreshPromise;
    } catch (error) {
      console.warn(
        "[Desktop AuthService] In-flight refresh failed while waiting",
        error,
      );
      return false;
    }
  }

  /** Reads claims without verifying them. Throws if the payload is not JSON. */
  private tokenPayload(token: string): Record<string, unknown> | null {
    const base64Url = token.split(".")[1];
    if (base64Url === undefined) return null;
    const base64 = base64Url
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(base64Url.length / 4) * 4, "=");
    return JSON.parse(atob(base64));
  }

  /**
   * Whether the token came from the provisioned company's SSO, so a session from before the
   * policy arrived, or for a previous company, is not kept. Supabase verifies the token itself.
   */
  private isCompanySession(token: string, connectionId: string): boolean {
    try {
      const saved = this.savedCompanySso();
      const methods = this.tokenPayload(token)?.amr;
      return (
        saved?.connectionId === connectionId &&
        Array.isArray(methods) &&
        methods.some(
          (item) =>
            item?.method === "sso/saml" && item.provider === saved?.providerId,
        )
      );
    } catch {
      return false;
    }
  }

  /** The account signed in on this device before the company's SSO applied, if any. */
  async accountReplacedByCompanySso(
    connectionId: string,
  ): Promise<string | null> {
    if (this.savedCompanySso()?.connectionId === connectionId) return null;
    const user = await this.getUserInfo();
    return user?.email || user?.username || null;
  }

  private savedCompanySso(): {
    connectionId: string;
    providerId: string;
  } | null {
    try {
      return JSON.parse(
        localStorage.getItem(COMPANY_SSO_PROVIDER_KEY) ?? "null",
      );
    } catch {
      return null;
    }
  }

  private async assertCompanySsoNotRequired(): Promise<void> {
    const config = await connectionModeService.getCurrentConfig();
    if (config?.company_sso_connection)
      throw new Error("Your administrator requires company single sign-on");
  }

  isTokenExpiringSoon(token: string, leewaySeconds = 30): boolean {
    if (this.shouldSimulateExpiredJwt()) {
      console.warn(
        "[Desktop AuthService] DEV: VITE_DEV_SIMULATE_EXPIRED_JWT — treating token as expired (isTokenExpiringSoon)",
      );
      return true;
    }
    try {
      const payload = this.tokenPayload(token);
      if (!payload) {
        console.warn(
          "[Desktop AuthService] Token malformed - less than 2 parts",
        );
        return true;
      }
      const expSeconds = typeof payload?.exp === "number" ? payload.exp : 0;

      if (!expSeconds) {
        console.warn("[Desktop AuthService] Token has no exp claim");
        return true;
      }

      const nowSeconds = Math.floor(Date.now() / 1000);
      const nowWithLeeway = nowSeconds + Math.max(0, leewaySeconds);
      const timeUntilExpiry = expSeconds - nowSeconds;
      const isExpiring = expSeconds <= nowWithLeeway;

      console.debug("[Desktop AuthService] Token expiry check:", {
        expiresIn: timeUntilExpiry + "s",
        leeway: leewaySeconds + "s",
        isExpiring,
      });

      return isExpiring;
    } catch (err) {
      // If parsing fails, treat token as unsafe/stale and force refresh path.
      console.warn("[Desktop AuthService] Token parsing failed:", err);
      return true;
    }
  }

  async refreshToken(serverUrl: string): Promise<boolean> {
    // Prevent concurrent refresh attempts - reuse in-flight refresh
    if (this.refreshPromise) {
      console.log(
        "[Desktop AuthService] Refresh already in progress, awaiting existing refresh",
      );
      return this.refreshPromise;
    }

    this.refreshPromise = this.boundedRefresh((signal) =>
      this._doRefreshToken(serverUrl, signal),
    );
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async _doRefreshToken(
    serverUrl: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    // A refresh that lost the boundedRefresh race must not write auth state: the UI is
    // already signed out, and a late logout() would clear the next session's credentials.
    const epoch = this.refreshEpoch;
    try {
      console.log("[Desktop AuthService] Refreshing auth token");
      this.setAuthStatus("refreshing", this.userInfo);

      const currentToken = await this.getAuthToken();
      if (epoch !== this.refreshEpoch) return false;
      if (!currentToken) {
        if (epoch === this.refreshEpoch) {
          this.setAuthStatus("unauthenticated", null);
        }
        return false;
      }

      // Call the server's refresh endpoint using Tauri HTTP client so the desktop
      // User-Agent is sent - the backend uses it to issue long-lived desktop tokens.
      const response = await tauriHttpClient.post(
        `${serverUrl}/api/v1/auth/refresh`,
        {},
        {
          headers: {
            Authorization: `Bearer ${currentToken}`,
          },
          signal,
        },
      );

      const token =
        response.data?.session?.access_token ??
        response.data?.access_token ??
        response.data?.token;

      if (!token) {
        console.error(
          "[Desktop AuthService] Refresh response missing token payload",
        );
        if (epoch === this.refreshEpoch) {
          this.setAuthStatus("unauthenticated", null);
        }
        return false;
      }

      if (epoch !== this.refreshEpoch) {
        return false;
      }

      // Save token to all storage locations
      await this.saveRefreshedToken(
        "selfhosted",
        serverUrl,
        currentToken,
        token,
      );
      if (epoch !== this.refreshEpoch) return false;

      const userInfo = await this.getUserInfo();
      if (epoch !== this.refreshEpoch) return false;
      this.setAuthStatus("authenticated", userInfo);

      console.log("[Desktop AuthService] Token refreshed successfully");
      return true;
    } catch (error) {
      console.error("[Desktop AuthService] Token refresh failed:", error);
      if (epoch === this.refreshEpoch) {
        await this.handleRefreshFailure(error);
      }

      return false;
    }
  }

  async refreshSupabaseToken(authServerUrl: string): Promise<boolean> {
    // Prevent concurrent refresh attempts - reuse in-flight refresh
    if (this.refreshPromise) {
      console.log(
        "[Desktop AuthService] Refresh already in progress, awaiting existing refresh",
      );
      return this.refreshPromise;
    }

    this.refreshPromise = this.boundedRefresh((signal) =>
      this._doRefreshSupabaseToken(authServerUrl, signal),
    );
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async _doRefreshSupabaseToken(
    authServerUrl: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    const epoch = this.refreshEpoch;
    try {
      console.log("[Desktop AuthService] Refreshing Supabase token");
      const currentToken = await this.getAuthToken();
      if (epoch !== this.refreshEpoch) return false;
      this.setAuthStatus("refreshing", this.userInfo);

      const refreshToken = await this.getRefreshToken();
      if (epoch !== this.refreshEpoch) return false;
      if (!refreshToken) {
        console.error("[Desktop AuthService] No refresh token available");
        if (epoch === this.refreshEpoch) {
          this.setAuthStatus("unauthenticated", null);
        }
        return false;
      }

      // Call Supabase refresh endpoint
      const response = await axios.post(
        `${authServerUrl}/auth/v1/token?grant_type=refresh_token`,
        {
          refresh_token: refreshToken,
        },
        {
          headers: {
            apikey: SUPABASE_KEY,
            "Content-Type": "application/json",
          },
          timeout: AuthService.REFRESH_REQUEST_TIMEOUT_MS,
          signal,
        },
      );

      const { access_token, refresh_token: newRefreshToken } = response.data;

      if (epoch !== this.refreshEpoch) {
        return false;
      }

      // Save new tokens
      await this.saveRefreshedToken(
        "saas",
        authServerUrl,
        currentToken,
        access_token,
        newRefreshToken,
      );
      if (epoch !== this.refreshEpoch) return false;

      const userInfo = await this.getUserInfo();
      if (epoch !== this.refreshEpoch) return false;
      this.setAuthStatus("authenticated", userInfo);

      console.log(
        "[Desktop AuthService] Supabase token refreshed successfully",
      );
      return true;
    } catch (error) {
      console.error(
        "[Desktop AuthService] Supabase token refresh failed:",
        error,
      );
      if (epoch === this.refreshEpoch) {
        await this.handleRefreshFailure(error);
      }

      return false;
    }
  }

  async initializeAuthState(): Promise<void> {
    console.log("[Desktop AuthService] Initializing auth state...");
    // If we are on the login/setup screen, don't auto-restore a previous session; clear instead
    const path = typeof window !== "undefined" ? window.location.pathname : "";
    if (path.startsWith("/login") || path.startsWith("/setup")) {
      // Check if token exists in storage (user just logged in via web flow)
      const tokenInStorage =
        typeof window !== "undefined"
          ? localStorage.getItem("stirling_jwt")
          : null;
      if (tokenInStorage) {
        console.log(
          "[Desktop AuthService] On login/setup path with token present - skipping validation",
        );
        console.log(
          "[Desktop AuthService] Login flow will handle authentication state",
        );
        // Return early to avoid clearing partial state during login completion
        // The login completion handler (completeSelfHostedSession) will:
        // 1. Fetch and save user info
        // 2. Set auth status to authenticated
        return;
      } else {
        console.log(
          "[Desktop AuthService] On login/setup path, clearing any cached auth",
        );
        // Local clear only; avoid backend logout to prevent noisy errors when already unauthenticated
        await this.clearTokenEverywhere().catch(() => {});
        try {
          await invoke("clear_user_info");
        } catch (err) {
          console.warn(
            "[Desktop AuthService] Failed to clear user info on login/setup init",
            err,
          );
        }
        this.setAuthStatus("unauthenticated", null);
        return;
      }
    }

    const token = await this.getAuthToken();
    const userInfo = await this.getUserInfo();

    if (token && userInfo) {
      console.log("[Desktop AuthService] Found existing token and user info");
      this.setAuthStatus("authenticated", userInfo);
      console.log(
        "[Desktop AuthService] Auth state initialized as authenticated",
      );
    } else {
      console.log("[Desktop AuthService] No token or user info found");
      this.setAuthStatus("unauthenticated", null);
      console.log(
        "[Desktop AuthService] Auth state initialized as unauthenticated",
      );

      // Defensive: ensure any partial tokens are purged to prevent auto-login loops.
      // Skip when simulating expiry — the token is real and must not be destroyed.
      if (!this.shouldSimulateExpiredJwt()) {
        await this.clearTokenEverywhere().catch(() => {});
      }
    }
  }

  /**
   * Start OAuth login flow by opening system browser with localhost callback
   */
  async loginWithOAuth(
    provider: string,
    authServerUrl: string,
    successHtml: string,
    errorHtml: string,
  ): Promise<UserInfo> {
    await this.assertCompanySsoNotRequired();
    try {
      console.log(
        "[Desktop AuthService] Starting OAuth login with provider:",
        provider,
      );
      this.setAuthStatus("oauth_pending", null);

      // Validate Supabase key is configured for OAuth
      if (!SUPABASE_KEY) {
        throw new Error(
          "VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY is not configured",
        );
      }

      // Call Rust command which:
      // 1. Starts localhost HTTP server on random port
      // 2. Opens browser to OAuth provider
      // 3. Waits for callback
      // 4. Returns tokens
      const result = await invoke<OAuthCallbackResult>("start_oauth_login", {
        provider,
        authServerUrl,
        supabaseKey: SUPABASE_KEY,
        successHtml,
        errorHtml,
      });

      console.log(
        "[Desktop AuthService] OAuth authentication successful, storing tokens",
      );
      console.log(
        "[Desktop AuthService] OAuth result - has access_token:",
        !!result.access_token,
      );
      console.log(
        "[Desktop AuthService] OAuth result - has refresh_token:",
        !!result.refresh_token,
      );
      console.log(
        "[Desktop AuthService] OAuth result - expires_in:",
        result.expires_in,
      );

      // Save token and refresh token to all storage locations
      await this.saveTokenEverywhere(result.access_token, result.refresh_token);

      // Fetch user info from Supabase using the access token
      const userInfo = await this.fetchSupabaseUserInfo(
        authServerUrl,
        result.access_token,
      );

      // Save user info to store
      await invoke("save_user_info", {
        username: userInfo.username,
        email: userInfo.email || null,
      });

      this.setAuthStatus("authenticated", userInfo);
      console.log("[Desktop AuthService] OAuth login successful");

      return userInfo;
    } catch (error) {
      console.error(
        "[Desktop AuthService] Failed to complete OAuth login:",
        error,
      );
      this.setAuthStatus("unauthenticated", null);
      throw error;
    }
  }

  /**
   * Signs in through a company's SAML provider in the system browser. The session
   * is stored only after the server admits it. Rejects with an AuthServiceError carrying the
   * server's code when it refuses, or `browser_login_cancelled`.
   */
  async loginWithCompanySso(
    connectionId: string,
    successHtml: string,
    errorHtml: string,
  ): Promise<UserInfo> {
    const api = this.companySsoApi();
    this.setAuthStatus("oauth_pending", null);
    try {
      const { data: attempt } = await tauriHttpClient.post<{
        attempt: string;
        providerId: string;
      }>(`${api}/start`, { connectionId });
      const session = await invoke<OAuthCallbackResult>(
        "start_company_sso_login",
        {
          providerId: attempt.providerId,
          authServerUrl: STIRLING_SAAS_URL,
          supabaseKey: SUPABASE_KEY,
          successHtml,
          errorHtml,
        },
      );
      const { data: admission } = await tauriHttpClient.post<{
        active: boolean;
      }>(
        `${api}/complete`,
        { attempt: attempt.attempt },
        { headers: { Authorization: `Bearer ${session.access_token}` } },
      );
      if (!admission.active)
        throw new Error("Company sign-in could not be completed. Try again.");

      localStorage.setItem(
        COMPANY_SSO_PROVIDER_KEY,
        JSON.stringify({ connectionId, providerId: attempt.providerId }),
      );
      await this.saveTokenEverywhere(
        session.access_token,
        session.refresh_token,
      );
      const userInfo = await this.fetchSupabaseUserInfo(
        STIRLING_SAAS_URL,
        session.access_token,
      );
      await invoke("save_user_info", {
        username: userInfo.username,
        email: userInfo.email || null,
      });
      this.setAuthStatus("authenticated", userInfo);
      return userInfo;
    } catch (error) {
      this.setAuthStatus("unauthenticated", null);
      throw this.companySsoError(error);
    }
  }

  /**
   * Finds the company connection assigned to a work email's domain. Rejects with the server's
   * reason when no company uses it.
   */
  async discoverCompanySso(email: string): Promise<string> {
    try {
      const { data } = await tauriHttpClient.post<{ connectionId: string }>(
        `${this.companySsoApi()}/discover`,
        { email },
      );
      return data.connectionId;
    } catch (error) {
      throw this.companySsoError(error);
    }
  }

  private companySsoApi(): string {
    return `${STIRLING_SAAS_BACKEND_API_URL.replace(/\/+$/, "")}/api/v1/company-sso`;
  }

  private companySsoError(error: unknown): unknown {
    // Native commands reject with a plain string.
    if (typeof error === "string") return new AuthServiceError(error, error);
    if (
      axios.isAxiosError<{ code?: string; message?: string }>(error) &&
      error.response?.data?.message
    )
      return new AuthServiceError(
        error.response.data.message,
        error.response.data.code,
      );
    return error;
  }

  /** Ends a wait for a browser sign-in the user abandoned. */
  async cancelBrowserLogin(): Promise<void> {
    await invoke("cancel_browser_login");
  }

  /**
   * Self-hosted SSO/OAuth2 flow for the desktop app.
1   * Opens the system browser and waits for a deep link callback with the JWT.
   */
  async loginWithSelfHostedOAuth(
    providerPath: string,
    serverUrl: string,
  ): Promise<UserInfo> {
    // Generate and store nonce for CSRF protection
    const nonce = generateId();
    sessionStorage.setItem("oauth_nonce", nonce);
    console.log(
      "[Desktop AuthService] Generated OAuth nonce for CSRF protection",
    );

    const trimmedServer = serverUrl.replace(/\/+$/, "");
    const fullUrl = providerPath.startsWith("http")
      ? providerPath
      : `${trimmedServer}${providerPath.startsWith("/") ? providerPath : `/${providerPath}`}`;
    let authUrl = fullUrl;
    try {
      const parsed = new URL(fullUrl);
      parsed.searchParams.set("tauri", "1");
      parsed.searchParams.set("nonce", nonce);
      authUrl = parsed.toString();
    } catch {
      // ignore URL parsing failures
    }

    // Register deep-link listener before opening browser to avoid callback races on first launch.
    return this.waitForDeepLinkCompletion(trimmedServer, async () => {
      if (!(await this.openInSystemBrowser(authUrl))) {
        throw new Error(
          "Unable to open system browser for SSO. Please check your system settings.",
        );
      }
    });
  }

  /**
   * Wait for a deep-link event to complete self-hosted SSO after system browser OAuth
   */
  private async waitForDeepLinkCompletion(
    serverUrl: string,
    startFlow?: () => Promise<void>,
  ): Promise<UserInfo> {
    if (!isTauri()) {
      throw new Error(
        "Deep link authentication is only supported in Tauri desktop app.",
      );
    }

    this.selfHostedDeepLinkFlowActive = true;

    return new Promise<UserInfo>((resolve, reject) => {
      let completed = false;
      let unlisten: (() => void) | null = null;

      const timeoutId = window.setTimeout(() => {
        if (!completed) {
          completed = true;
          if (unlisten) unlisten();
          sessionStorage.removeItem("oauth_nonce");
          this.selfHostedDeepLinkFlowActive = false;
          reject(new Error("SSO login timed out. Please try again."));
        }
      }, 120_000);

      listen<string>("deep-link", async (event) => {
        const url = event.payload;
        if (!url || completed) return;
        try {
          const parsed = new URL(url);
          const hash = parsed.hash.replace(/^#/, "");
          const params = new URLSearchParams(hash);
          const type = params.get("type") || parsed.searchParams.get("type");
          const error = params.get("error") || parsed.searchParams.get("error");
          if (type === "sso-error" || error) {
            completed = true;
            if (unlisten) unlisten();
            clearTimeout(timeoutId);
            sessionStorage.removeItem("oauth_nonce");
            this.selfHostedDeepLinkFlowActive = false;
            reject(new Error(error || "Authentication was not successful."));
            return;
          }
          if (type !== "sso" && type !== "sso-selfhosted") {
            return;
          }
          const token =
            params.get("access_token") ||
            parsed.searchParams.get("access_token");
          if (!token) {
            return;
          }

          // CSRF Protection: Validate nonce before accepting token
          const nonceFromUrl =
            params.get("nonce") || parsed.searchParams.get("nonce");
          const storedNonce = sessionStorage.getItem("oauth_nonce");

          if (!nonceFromUrl || !storedNonce || nonceFromUrl !== storedNonce) {
            completed = true;
            if (unlisten) unlisten();
            clearTimeout(timeoutId);
            sessionStorage.removeItem("oauth_nonce");
            this.selfHostedDeepLinkFlowActive = false;
            console.error(
              "[Desktop AuthService] Nonce validation failed - potential CSRF attack",
            );
            reject(
              new Error(
                "Invalid authentication state. Nonce validation failed.",
              ),
            );
            return;
          }

          completed = true;
          if (unlisten) unlisten();
          clearTimeout(timeoutId);
          sessionStorage.removeItem("oauth_nonce");
          this.selfHostedDeepLinkFlowActive = false;
          console.log("[Desktop AuthService] Nonce validated successfully");

          const userInfo = await this.completeSelfHostedSession(
            serverUrl,
            token,
          );
          // Ensure connection mode is set and backend is ready (in case caller doesn't)
          try {
            await connectionModeService.switchToSelfHosted({ url: serverUrl });
            await tauriBackendService.initializeExternalBackend();
          } catch (e) {
            console.warn(
              "[Desktop AuthService] Failed to initialize backend after deep link:",
              e,
            );
          }
          resolve(userInfo);
        } catch (err) {
          completed = true;
          if (unlisten) unlisten();
          clearTimeout(timeoutId);
          sessionStorage.removeItem("oauth_nonce");
          this.selfHostedDeepLinkFlowActive = false;
          reject(
            err instanceof Error ? err : new Error("Failed to complete SSO"),
          );
        }
      })
        .then(async (fn) => {
          unlisten = fn;

          if (!startFlow || completed) {
            return;
          }

          try {
            await startFlow();
          } catch (err) {
            if (completed) {
              return;
            }
            completed = true;
            if (unlisten) unlisten();
            clearTimeout(timeoutId);
            sessionStorage.removeItem("oauth_nonce");
            this.selfHostedDeepLinkFlowActive = false;
            reject(
              err instanceof Error
                ? err
                : new Error("Failed to start SSO login"),
            );
          }
        })
        .catch((err) => {
          if (completed) {
            return;
          }
          completed = true;
          if (unlisten) unlisten();
          clearTimeout(timeoutId);
          sessionStorage.removeItem("oauth_nonce");
          this.selfHostedDeepLinkFlowActive = false;
          reject(
            err instanceof Error
              ? err
              : new Error("Failed to listen for deep link events"),
          );
        });
    });
  }

  private async openInSystemBrowser(url: string): Promise<boolean> {
    if (!isTauri()) {
      return false;
    }
    try {
      // Prefer plugin-shell (2.x) if available
      await shellOpen(url);
      return true;
    } catch (err) {
      console.error("Failed to open system browser for SSO:", err);
      return false;
    }
  }

  /**
   * Save JWT + user info for self-hosted SSO logins
   */
  async completeSelfHostedSession(
    serverUrl: string,
    token: string,
  ): Promise<UserInfo> {
    await connectionModeService.assertSelfHostedAllowed(serverUrl);
    const userInfo = await this.fetchSelfHostedUserInfo(serverUrl, token);

    await this.saveTokenEverywhere(token);
    await invoke("save_user_info", {
      username: userInfo.username,
      email: userInfo.email || null,
    });

    this.setAuthStatus("authenticated", userInfo);
    return userInfo;
  }

  private async fetchSelfHostedUserInfo(
    serverUrl: string,
    token: string,
  ): Promise<UserInfo> {
    try {
      const response = await axios.get(
        `${serverUrl.replace(/\/+$/, "")}/api/v1/auth/me`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      const data = response.data;
      const user = data.user || data;

      return {
        username: user.username || user.email || "User",
        email: user.email || undefined,
      };
    } catch (error) {
      console.error(
        "[Desktop AuthService] Failed to fetch user info after SSO:",
        error,
      );
      throw error;
    }
  }

  /**
   * Fetch user info from Supabase using access token
   */
  private async fetchSupabaseUserInfo(
    authServerUrl: string,
    accessToken: string,
  ): Promise<UserInfo> {
    try {
      const userEndpoint = `${authServerUrl}/auth/v1/user`;

      const response = await axios.get(userEndpoint, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          apikey: SUPABASE_KEY,
        },
      });

      const data = response.data;
      console.log("User info fetched:", data.email);

      return {
        username: data.user_metadata?.full_name || data.email || "Unknown",
        email: data.email,
      };
    } catch (error) {
      console.error("Failed to fetch user info from Supabase:", error);
      // Fallback to basic info
      return {
        username: "User",
        email: undefined,
      };
    }
  }
}

export const authService = AuthService.getInstance();
