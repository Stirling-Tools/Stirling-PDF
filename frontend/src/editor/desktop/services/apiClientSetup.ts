import type { AxiosInstance, InternalAxiosRequestConfig } from "axios";
import { alert } from "@editor/components/toast";
import { setupApiInterceptors as coreSetup } from "@editor-core/services/apiClientSetup";
import { tauriBackendService } from "@editor/services/tauriBackendService";
import { createBackendNotReadyError } from "@editor/constants/backendErrors";
import { operationRouter } from "@editor/services/operationRouter";
import { authService } from "@editor/services/authService";
import { getAccessToken } from "@editor/auth/session";
import { connectionModeService } from "@editor/services/connectionModeService";
import {
  STIRLING_SAAS_URL,
  STIRLING_SAAS_BACKEND_API_URL,
} from "@editor/constants/connection";
import { reportCompanySsoRequired } from "@editor/services/companySsoRequired";
import { decodeDownloadError } from "@editor/services/paygErrorInterceptor";
import { OPEN_SIGN_IN_EVENT } from "@editor/constants/signInEvents";
import i18n from "@editor/i18n";
import { requireAutomationSession } from "@editor/services/serverAutomationSession";
import {
  requiresBundledBackend,
  requiresConnectedServer,
} from "@editor/services/bundledBackendOnly";

/**
 * Auth headers for raw fetch() calls (the AI SSE stream) — desktop variant.
 *
 * Core's getAuthHeaders returns {} and proprietary's reads the JWT from
 * localStorage, but desktop keeps its JWT in the Tauri secure store. So this
 * pulls the token via getAccessToken() (mirroring the axios request interceptor,
 * including waiting out an in-flight refresh) — without it the orchestrate
 * stream hits the SaaS backend with no Authorization header and 401s.
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  await authService.awaitRefreshIfInProgress();
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function bundledBackendUrl(): string {
  const url = tauriBackendService.getBackendUrl();
  if (!url) throw createBackendNotReadyError();
  return url.replace(/\/$/, "");
}

const BACKEND_TOAST_COOLDOWN_MS = 4000;
let lastBackendToast = 0;

// Extended config for custom properties
interface ExtendedRequestConfig extends InternalAxiosRequestConfig {
  automationSession?: string;
  operationName?: string;
  skipBackendReadyCheck?: boolean;
  skipAuthRedirect?: boolean;
  /** Caller reports its own failures; the shared error toasts stay quiet. */
  suppressErrorToast?: boolean;
  _retry?: boolean;
  _isSaaSRequest?: boolean;
}

/**
 * Desktop-specific API interceptors
 * - Reuses the core interceptors
 * - Dynamically sets base URL based on connection mode
 * - Adds auth token for remote server requests
 * - Blocks API calls while the bundled backend is still starting
 * - Handles auth token refresh on 401 errors
 */
export function setupApiInterceptors(client: AxiosInstance): void {
  coreSetup(client);

  // Request interceptor: Set base URL and auth headers dynamically
  client.interceptors.request.use(
    async (config: InternalAxiosRequestConfig) => {
      const extendedConfig = config as ExtendedRequestConfig;
      if (extendedConfig.automationSession) {
        await requireAutomationSession(extendedConfig.automationSession);
      }

      // IMPORTANT: Check backend readiness BEFORE modifying URL
      // Pattern matching in shouldSkipBackendReadyCheck() needs original relative URL
      const originalUrl = extendedConfig.url;

      const skipCheck = extendedConfig.skipBackendReadyCheck === true;
      const skipForSaaSBackend =
        await operationRouter.shouldSkipBackendReadyCheck(
          originalUrl,
          extendedConfig.endpointName,
        );

      try {
        // Get the appropriate base URL for this request
        const bundledOnly = requiresBundledBackend(
          originalUrl,
          extendedConfig.data,
        );
        const baseUrl = bundledOnly
          ? bundledBackendUrl()
          : originalUrl &&
              requiresConnectedServer(originalUrl, extendedConfig.data)
            ? await operationRouter.getServerOnlyBaseUrl(
                originalUrl,
                extendedConfig.endpointName,
              )
            : await operationRouter.getBaseUrl(
                originalUrl,
                extendedConfig.endpointName,
              );

        // Build the full URL
        if (extendedConfig.url && !extendedConfig.url.startsWith("http")) {
          extendedConfig.url = `${baseUrl}${extendedConfig.url}`;
        }

        // Debug logging
        console.debug(`[apiClientSetup] Request to: ${extendedConfig.url}`);

        // Determine if this request needs authentication
        // - Local bundled backend: No auth (security disabled)
        // - SaaS backend: Needs auth token
        // - Self-hosted backend: Needs auth token
        const isRemote =
          !bundledOnly && (await operationRouter.isSelfHostedMode());
        // A request targets the SaaS backend either because operationRouter
        // routed a relative path there, OR because the caller passed an absolute
        // SaaS URL. The latter matters for the AI result-file download: it hits
        // ${getAiBaseUrl()}/api/v1/general/files/..., and /api/v1/general/*
        // normally routes local-first — so without this it would reach the cloud
        // engine with no token and 401. Check the FINAL url (post-prefixing).
        const saasBase = STIRLING_SAAS_BACKEND_API_URL ?? "";
        const finalUrl = extendedConfig.url ?? "";
        const isSaaSBackendRequest =
          baseUrl === STIRLING_SAAS_BACKEND_API_URL ||
          (saasBase !== "" && finalUrl.startsWith(saasBase));
        const needsAuth = isRemote || isSaaSBackendRequest;

        // Tag request so error handler can identify SaaS backend errors without URL matching
        extendedConfig._isSaaSRequest = isSaaSBackendRequest;

        console.debug(
          `[apiClientSetup] Auth check: isRemote=${isRemote}, isSaaSBackendRequest=${isSaaSBackendRequest}, needsAuth=${needsAuth}, baseUrl=${baseUrl}`,
        );

        if (needsAuth) {
          // Enable credentials for session management
          extendedConfig.withCredentials = true;

          // If another request is already refreshing, wait before attaching token
          await authService.awaitRefreshIfInProgress();
          const token = await getAccessToken();

          if (token) {
            extendedConfig.headers.Authorization = `Bearer ${token}`;
            console.debug(
              `[apiClientSetup] Added auth token for request to: ${extendedConfig.url}`,
            );
          } else {
            console.warn(
              `[apiClientSetup] No auth token available for: ${extendedConfig.url}`,
            );
          }
        } else {
          // Local bundled backend: disable credentials (security disabled)
          extendedConfig.withCredentials = false;
        }
      } catch (error) {
        return Promise.reject(error);
      }

      // Backend readiness check (for local backend)
      const isSaaS = await operationRouter.isSaaSMode();
      const backendHealthy = tauriBackendService.isOnline;
      const backendStatus = tauriBackendService.getBackendStatus();
      const backendPort = tauriBackendService.getBackendPort();

      console.debug(
        `[apiClientSetup] Backend readiness check for ${extendedConfig.url}: isSaaS=${isSaaS}, skipCheck=${skipCheck}, skipForSaaSBackend=${skipForSaaSBackend}, backendHealthy=${backendHealthy}, backendStatus=${backendStatus}, backendPort=${backendPort}`,
      );

      if (isSaaS && !skipCheck && !skipForSaaSBackend && !backendHealthy) {
        const method = (extendedConfig.method || "get").toLowerCase();
        if (method !== "get") {
          const now = Date.now();
          if (now - lastBackendToast > BACKEND_TOAST_COOLDOWN_MS) {
            lastBackendToast = now;
            alert({
              alertType: "error",
              title: i18n.t("backendHealth.offline", "Backend Offline"),
              body: i18n.t(
                "backendHealth.wait",
                "Please wait for the backend to finish launching and try again.",
              ),
              isPersistentPopup: false,
            });
          }
        }
        return Promise.reject(createBackendNotReadyError());
      }

      return extendedConfig;
    },
    (error) => Promise.reject(error),
  );

  // Response interceptor: Handle auth errors and update credits from headers
  client.interceptors.response.use(
    async (response) => {
      // Check for credit balance update in response headers
      // Backend includes X-Credits-Remaining header after operations that consume credits
      const creditsHeader = response.headers["x-credits-remaining"];

      if (creditsHeader !== undefined && creditsHeader !== null) {
        const creditsRemaining = parseInt(creditsHeader, 10);

        if (!isNaN(creditsRemaining)) {
          // Dispatch event with new balance for immediate update
          window.dispatchEvent(
            new CustomEvent("credits:updated", {
              detail: { creditsRemaining },
            }),
          );
        }
      }

      return response;
    },
    async (error) => {
      const originalRequest = error.config as ExtendedRequestConfig;
      const requestUrl = String(originalRequest?.url || "");
      if (error.response?.status === 403 && originalRequest?._isSaaSRequest) {
        reportCompanySsoRequired(
          403,
          await decodeDownloadError(error.response.data),
        );
      }
      const isAuthProbeRequest = requestUrl.includes("/api/v1/auth/me");

      // Handle 401 Unauthorized - try to refresh token
      if (error.response?.status === 401 && !originalRequest._retry) {
        // `/auth/me` is used as a probe by session bootstrap; refreshing here can
        // create recursion (refresh -> save token -> jwt-available -> /auth/me).
        if (isAuthProbeRequest) {
          return Promise.reject(error);
        }
        if (typeof window !== "undefined") {
          console.warn(
            "[apiClientSetup] 401 on path:",
            window.location.pathname,
            "url:",
            originalRequest.url,
          );
        }
        if (originalRequest.skipAuthRedirect) {
          return Promise.reject(error);
        }
        // No token attached: stay silent for background GETs (endpoint probes
        // before sign-in), but surface the sign-in modal for mutations so the
        // user isn't left with a no-op click.
        if (!originalRequest.headers.Authorization) {
          const method = (originalRequest.method || "get").toLowerCase();
          if (method !== "get") {
            window.dispatchEvent(
              new CustomEvent(OPEN_SIGN_IN_EVENT, {
                detail: { locked: false },
              }),
            );
          }
          return Promise.reject(error);
        }
        originalRequest._retry = true;

        console.debug(
          `[apiClientSetup] 401 error, attempting token refresh for: ${originalRequest.url}`,
        );

        const isRemote = await operationRouter.isSelfHostedMode();
        let refreshed = false;

        if (isRemote) {
          // Self-hosted mode: use Spring Boot refresh endpoint
          const serverConfig = await connectionModeService.getServerConfig();
          if (serverConfig) {
            refreshed = await authService.refreshToken(serverConfig.url);
          }
        } else {
          // SaaS mode: use Supabase refresh endpoint
          refreshed = await authService.refreshSupabaseToken(STIRLING_SAAS_URL);
        }

        if (refreshed) {
          // Retry the original request with new token
          const token = await getAccessToken();
          console.debug(
            `[apiClientSetup] Token refreshed, retrying request to: ${originalRequest.url}`,
          );

          if (token) {
            originalRequest.headers.Authorization = `Bearer ${token}`;
          } else {
            console.error(
              `[apiClientSetup] No token available after successful refresh!`,
            );
          }

          return client.request(originalRequest);
        }

        // Refresh failed - prompt for re-authentication via the sign-in modal.
        window.dispatchEvent(
          new CustomEvent(OPEN_SIGN_IN_EVENT, { detail: { locked: false } }),
        );
      }

      return Promise.reject(error);
    },
  );
}
