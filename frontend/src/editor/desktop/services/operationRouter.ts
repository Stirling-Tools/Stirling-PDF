import i18n from "@editor/i18n";
import {
  isLocalProcessingOnly,
  requiresOffDeviceProcessing,
  documentPrivacyError,
} from "@editor/services/documentPrivacyService";
import { authService } from "@editor/services/authService";
import {
  connectionModeService,
  type ConnectionMode,
} from "@editor/services/connectionModeService";
import { tauriBackendService } from "@editor/services/tauriBackendService";
import { endpointAvailabilityService } from "@editor/services/endpointAvailabilityService";
import { selfHostedServerMonitor } from "@editor/services/selfHostedServerMonitor";
import { requiresSignIn } from "@editor/services/signInRequiredEndpoints";
import { STIRLING_SAAS_BACKEND_API_URL } from "@editor/constants/connection";
import { purviewEnabled } from "@editor/services/purview";
import {
  CONVERSION_ENDPOINTS,
  ENDPOINT_NAMES,
} from "@editor/constants/convertConstants";

export type ExecutionTarget = "local" | "remote";

/** Where a standalone tool runs in `mode`, before any per-endpoint capability fallback. */
export function executionTargetFor(mode: ConnectionMode): ExecutionTarget {
  return mode === "saas" || mode === "local" ? "local" : "remote";
}

export class OperationRouter {
  private static instance: OperationRouter;

  static getInstance(): OperationRouter {
    if (!OperationRouter.instance) {
      OperationRouter.instance = new OperationRouter();
    }
    return OperationRouter.instance;
  }

  private isServerAutomationEndpoint(endpoint = ""): boolean {
    const path = endpoint.startsWith("http")
      ? new URL(endpoint).pathname
      : endpoint;
    if (
      /^\/api\/v1\/(policies|processing-folders|automation|pipeline)(?:[/?]|$)/.test(
        path,
      )
    )
      return true;
    return (
      purviewEnabled() &&
      /^\/api\/v1\/(rights-management|connected-accounts)(?:[/?]|$)/.test(path)
    );
  }

  /** Resolves the authenticated server; automation must never fall back to the bundled backend. */
  async getConnectedServerBaseUrl(): Promise<string> {
    if (await isLocalProcessingOnly()) throw documentPrivacyError();
    const mode = await connectionModeService.getCurrentMode();
    await authService.awaitRefreshIfInProgress();
    if (mode === "local" || !(await authService.isAuthenticated())) {
      throw new Error(
        i18n.t(
          "localMode.automationUnavailable",
          "Sign in to Stirling Cloud or a self-hosted server to use processing folders and pipelines.",
        ),
      );
    }
    const url =
      mode === "saas"
        ? STIRLING_SAAS_BACKEND_API_URL
        : (await connectionModeService.getServerConfig())?.url;
    if (!url) throw new Error("Server configuration not found");
    return url.replace(/\/$/, "");
  }

  /** Like {@link getBaseUrl}, but an offline self-hosted server is an error, never the bundled backend. */
  async getServerOnlyBaseUrl(
    operation: string,
    endpointName?: string,
  ): Promise<string> {
    if (
      (await connectionModeService.getCurrentMode()) === "selfhosted" &&
      selfHostedServerMonitor.getSnapshot().status === "offline"
    ) {
      throw new Error(
        i18n.t(
          "selfHosted.offline.serverSigning",
          "Your Stirling-PDF server is offline. Signing with the server's certificate needs it, so reconnect and try again.",
        ),
      );
    }
    return this.getBaseUrl(operation, endpointName);
  }

  private signInRequiredError(): Error {
    // Open the connection settings so the user can sign in
    window.dispatchEvent(
      new CustomEvent("appConfig:navigate", {
        detail: { key: "connectionMode" },
      }),
    );
    return new Error(
      i18n.t(
        "localMode.toolUnavailable",
        "This tool requires an account. Sign in to Stirling Cloud or connect to a self-hosted server to use it.",
      ),
    );
  }

  /** Standalone tools route by connection mode. Automation endpoints never reach here —
   *  getBaseUrl resolves those via getConnectedServerBaseUrl before this is consulted. */
  async getExecutionTarget(): Promise<ExecutionTarget> {
    return executionTargetFor(await connectionModeService.getCurrentMode());
  }

  /**
   * Cloud-only endpoints: features the local bundled backend does NOT serve, so
   * in SaaS mode they must ALWAYS hit the SaaS cloud backend (never local).
   * These are not tool (PDF-processing) endpoints — they're account/billing/
   * automation platform features — so they bypass the local-first tool routing.
   * @param endpoint - The endpoint path to check
   * @returns true if endpoint must route to the SaaS backend
   */
  private isSaaSBackendEndpoint(endpoint?: string): boolean {
    if (!endpoint) return false;

    const saasBackendPatterns = [
      /^\/api\/v1\/team\//, // Team management
      /^\/api\/v1\/auth\//, // Supabase auth (SaaS mode)
      /^\/api\/v1\/payg\//, // PAYG wallet / spend-cap / billing
      /^\/api\/v1\/policies(?:\/|$)/, // Policy runs — must bill via the cloud
      /^\/api\/v1\/automation(?:[/?]|$)/, // Automate / classification meter - must bill via the cloud
      /^\/api\/v1\/ai\//, // AI engine (orchestrate, etc.) — runs in the cloud
      // The roster follows the signed-in org. Listed path by path: their
      // prefixes also carry this instance's settings and licence, which stay local.
      /^\/api\/v1\/proprietary\/ui-data\/admin-settings(?:\/|$)/,
      /^\/api\/v1\/proprietary\/ui-data\/teams(?:\/|$)/,
      /^\/api\/v1\/user\/admin\//,
      /^\/api\/v1\/admin\/access\/grants(?:\/|$)/,
      /^\/api\/v1\/processing-folders(?:[/?]|$)/, // Processing folders — proprietary controller
      /^\/api\/v1\/storage(?:[/?]|$)/, // Server folders and their processed outputs
      /^\/api\/v1\/notifications(?:[/?]|$)/, // Failure notifications — proprietary controller
      // Add more cloud-only feature prefixes here as they land.
    ];

    return saasBackendPatterns.some((pattern) => pattern.test(endpoint));
  }

  /**
   * Check if endpoint is a tool endpoint (vs team/admin/config endpoints)
   * @param endpoint - The endpoint path to check
   * @returns true if endpoint is a tool endpoint
   */
  private isToolEndpoint(endpoint: string): boolean {
    const toolPatterns = [
      /^\/api\/v1\/general\//,
      /^\/api\/v1\/convert\//,
      /^\/api\/v1\/misc\//,
      /^\/api\/v1\/security\//,
      /^\/api\/v1\/filter\//,
      /^\/api\/v1\/multi-tool\//,
      /^\/api\/v1\/ui-data\//, // UI data endpoints for tools (e.g., OCR languages)
    ];

    return toolPatterns.some((pattern) => pattern.test(endpoint));
  }

  /**
   * A tool's own UI data, such as OCR's languages. Sign-in gates running the
   * tool, not setting it up, so these reach the bundled backend signed out.
   */
  private isUiDataEndpoint(endpoint: string): boolean {
    return /^\/api\/v1\/ui-data\//.test(endpoint);
  }

  /**
   * Extract endpoint name from endpoint path
   * @param endpoint - The endpoint path
   * @returns Endpoint name for backend capability checks
   *
   * Examples:
   * - "/api/v1/ui-data/ocr-pdf" -> "ocr-pdf"
   * - "/api/v1/misc/repair" -> "repair"
   * - "/api/v1/general/merge-pdfs" -> "merge-pdfs"
   * - "/api/v1/convert/pdf/presentation" -> "pdf-to-presentation"
   */
  private extractEndpointName(endpoint: string): string {
    // UI data endpoints: /api/v1/ui-data/{endpoint-name}
    const uiDataMatch = endpoint.match(/^\/api\/v1\/ui-data\/(.+)$/);
    if (uiDataMatch) {
      return uiDataMatch[1];
    }

    // Convert endpoints: Use reverse lookup from actual constants
    if (endpoint.startsWith("/api/v1/convert/")) {
      // Find the key in CONVERSION_ENDPOINTS that matches this path
      for (const [key, path] of Object.entries(CONVERSION_ENDPOINTS)) {
        if (path === endpoint) {
          // Use that key to get the endpoint name from ENDPOINT_NAMES
          return ENDPOINT_NAMES[key as keyof typeof ENDPOINT_NAMES];
        }
      }
      // Fallback to pattern-based extraction if not found in constants
      const convertMatch = endpoint.match(
        /^\/api\/v1\/convert\/([^/]+)\/([^/]+)$/,
      );
      if (convertMatch) {
        const [, from, to] = convertMatch;
        return `${from}-to-${to}`;
      }
    }

    // Tool operation endpoints: /api/v1/{category}/{endpoint-name}
    const toolMatch = endpoint.match(
      /^\/api\/v1\/(?:general|misc|security|filter|multi-tool)\/(.+)$/,
    );
    if (toolMatch) {
      return toolMatch[1];
    }

    // Not a recognized pattern, return as-is
    return endpoint;
  }

  /** The caller's endpoint key wins: one URL can serve several (PDF to text and to RTF). */
  private capabilityKey(operation: string, endpointName?: string): string {
    return endpointName || this.extractEndpointName(operation);
  }

  /**
   * Gets the base URL for an operation based on execution target
   * Enhanced with capability-based routing for tools not supported locally
   * @param operation - The operation endpoint path (for endpoint classification)
   * @param endpointName - Backend endpoint key, when the URL alone does not identify it
   * @returns Base URL for API calls
   */
  async getBaseUrl(operation?: string, endpointName?: string): Promise<string> {
    if (
      operation &&
      this.isToolEndpoint(operation) &&
      !this.isUiDataEndpoint(operation) &&
      (await requiresSignIn(this.capabilityKey(operation, endpointName))) &&
      (await connectionModeService.getCurrentMode()) === "local"
    ) {
      throw this.signInRequiredError();
    }
    if (await isLocalProcessingOnly()) {
      if (operation && requiresOffDeviceProcessing(operation))
        throw documentPrivacyError();
      if (!operation || !this.isSaaSBackendEndpoint(operation)) {
        const localUrl = tauriBackendService.getBackendUrl();
        if (!localUrl)
          throw new Error(
            "Backend URL not available - backend may still be starting",
          );
        if (
          operation &&
          this.isToolEndpoint(operation) &&
          !(await endpointAvailabilityService.isEndpointSupportedLocally(
            this.capabilityKey(operation, endpointName),
            localUrl,
          ))
        ) {
          throw documentPrivacyError();
        }
        return localUrl.replace(/\/$/, "");
      }
    }
    if (this.isServerAutomationEndpoint(operation)) {
      return this.getConnectedServerBaseUrl();
    }
    // An absolute URL already names its server. Resolving it would fall through to
    // the bundled backend in SaaS mode, which throws while that backend is starting.
    if (operation?.startsWith("http")) {
      return "";
    }
    const mode = await connectionModeService.getCurrentMode();

    // Local-only mode: route everything to local backend; open settings if tool unavailable
    if (mode === "local") {
      if (operation && this.isToolEndpoint(operation)) {
        const endpointToCheck = this.capabilityKey(operation, endpointName);
        const backendUrl = tauriBackendService.getBackendUrl();
        if (backendUrl) {
          const supportedLocally =
            await endpointAvailabilityService.isEndpointSupportedLocally(
              endpointToCheck,
              backendUrl,
            );
          if (!supportedLocally) {
            throw this.signInRequiredError();
          }
        }
      }
      const backendUrl = tauriBackendService.getBackendUrl();
      if (!backendUrl) {
        throw new Error(
          "Backend URL not available - backend may still be starting",
        );
      }
      return backendUrl.replace(/\/$/, "");
    }

    // Always route team endpoints to SaaS backend (existing logic)
    if (mode === "saas" && this.isSaaSBackendEndpoint(operation)) {
      if (!STIRLING_SAAS_BACKEND_API_URL) {
        throw new Error("VITE_SAAS_BACKEND_API_URL not configured");
      }
      console.debug(
        `[operationRouter] Routing ${operation} to SaaS backend (team endpoint)`,
      );
      return STIRLING_SAAS_BACKEND_API_URL.replace(/\/$/, "");
    }

    // NEW: Check if local backend supports this tool endpoint
    if (mode === "saas" && operation && this.isToolEndpoint(operation)) {
      // Extract endpoint name for capability check (e.g., "/api/v1/misc/repair" -> "repair")
      const endpointToCheck = this.capabilityKey(operation, endpointName);
      console.debug(
        `[operationRouter] Checking capability for ${operation} -> endpoint name: ${endpointToCheck}`,
      );

      const backendUrl = tauriBackendService.getBackendUrl();
      const backendHealthy = tauriBackendService.isOnline;

      // If the local backend isn't ready (no URL yet, or not yet healthy), skip the
      // capability check and fall through to local routing — the backend-readiness check
      // in the Axios interceptor will block non-GET requests until the backend is healthy.
      if (backendUrl && backendHealthy) {
        const supportedLocally =
          await endpointAvailabilityService.isEndpointSupportedLocally(
            endpointToCheck,
            backendUrl,
          );
        console.debug(
          `[operationRouter] Endpoint ${endpointToCheck} supported locally: ${supportedLocally}`,
        );

        if (!supportedLocally) {
          if (!STIRLING_SAAS_BACKEND_API_URL) {
            console.error(
              "[operationRouter] VITE_SAAS_BACKEND_API_URL not configured",
            );
            throw new Error(
              "Cloud processing is required for this tool but VITE_SAAS_BACKEND_API_URL is not configured. " +
                "Please check your environment configuration.",
            );
          }
          console.debug(
            `[operationRouter] Routing ${operation} to SaaS backend (not supported locally)`,
          );
          return STIRLING_SAAS_BACKEND_API_URL.replace(/\/$/, "");
        }

        // Supported locally - continue with local backend
        console.debug(
          `[operationRouter] Routing ${operation} to local backend (supported locally)`,
        );
      }
    }

    // Self-hosted fallback: when the remote server is offline, route tool endpoints
    // to the local bundled backend if it supports them.
    if (mode === "selfhosted" && operation && this.isToolEndpoint(operation)) {
      const { status } = selfHostedServerMonitor.getSnapshot();
      if (status === "offline") {
        const endpointToCheck = this.capabilityKey(operation, endpointName);
        const localUrl = tauriBackendService.getBackendUrl();
        if (localUrl) {
          const supportedLocally =
            await endpointAvailabilityService.isEndpointSupportedLocally(
              endpointToCheck,
              localUrl,
            );
          if (supportedLocally) {
            console.debug(
              `[operationRouter] Self-hosted server offline, routing ${operation} to local backend`,
            );
            return localUrl.replace(/\/$/, "");
          }
        }
        throw new Error(
          i18n.t(
            "selfHosted.offline.toolNotAvailableLocally",
            'Your Stirling-PDF server is offline and "{{endpoint}}" is not available on the local backend.',
            { endpoint: endpointToCheck },
          ),
        );
      }
    }

    // Existing logic for local/remote routing
    const target = await this.getExecutionTarget();

    if (target === "local") {
      // Use dynamically assigned port from backend service
      const backendUrl = tauriBackendService.getBackendUrl();
      if (!backendUrl) {
        throw new Error(
          "Backend URL not available - backend may still be starting",
        );
      }
      // Strip trailing slash to avoid double slashes in URLs
      return backendUrl.replace(/\/$/, "");
    }

    // Remote: get from server config
    const serverConfig = await connectionModeService.getServerConfig();
    if (!serverConfig) {
      console.warn("No server config found");
      throw new Error("Server configuration not found");
    }

    // Strip trailing slash to avoid double slashes in URLs
    return serverConfig.url.replace(/\/$/, "");
  }

  /**
   * Checks if we're currently in self-hosted mode
   */
  async isSelfHostedMode(): Promise<boolean> {
    const mode = await connectionModeService.getCurrentMode();
    return mode === "selfhosted";
  }

  /**
   * Checks if we're currently in SaaS mode
   */
  async isSaaSMode(): Promise<boolean> {
    const mode = await connectionModeService.getCurrentMode();
    return mode === "saas";
  }

  /**
   * Checks if an endpoint should skip the local backend readiness check
   * Returns true if the endpoint routes to SaaS backend (not local backend)
   * Enhanced to support capability-based routing
   * @param endpoint - The endpoint path to check
   * @param endpointName - Backend endpoint key, when the URL alone does not identify it
   * @returns Promise<boolean> - true if endpoint should skip backend readiness check
   */
  async shouldSkipBackendReadyCheck(
    endpoint?: string,
    endpointName?: string,
  ): Promise<boolean> {
    if (await isLocalProcessingOnly())
      return Boolean(
        endpoint &&
        this.isSaaSBackendEndpoint(endpoint) &&
        !requiresOffDeviceProcessing(endpoint),
      );
    if (this.isServerAutomationEndpoint(endpoint)) return true;
    if (endpoint?.startsWith("http")) return true;
    // Team endpoints always skip (existing logic)
    if (this.isSaaSBackendEndpoint(endpoint)) {
      return true;
    }

    // NEW: Skip if endpoint will be routed to SaaS due to local unavailability
    const mode = await connectionModeService.getCurrentMode();
    if (mode === "saas" && endpoint && this.isToolEndpoint(endpoint)) {
      const backendUrl = tauriBackendService.getBackendUrl();
      // Backend not ready — don't skip the readiness check; let it gate the request.
      if (!backendUrl || !tauriBackendService.isOnline) return false;
      const endpointToCheck = this.capabilityKey(endpoint, endpointName);
      const supportedLocally =
        await endpointAvailabilityService.isEndpointSupportedLocally(
          endpointToCheck,
          backendUrl,
        );
      return !supportedLocally; // Skip check if not supported locally
    }

    return false;
  }

  /**
   * Check if an endpoint will be routed to SaaS backend
   * Used by UI to show "Cloud" badges on tools
   * @param endpoint - The endpoint path to check
   * @returns Promise<boolean> - true if endpoint will route to SaaS
   */
  async willRouteToSaaS(endpoint: string): Promise<boolean> {
    if (await isLocalProcessingOnly()) return false;
    if (connectionModeService.getCachedOfflineLicensed()) return false;
    const mode = await connectionModeService.getCurrentMode();
    // In local mode, show cloud badge for tools not supported locally
    // (clicking them will prompt sign-in via onUnavailableClick)
    if (mode !== "saas" && mode !== "local") return false;

    // Team endpoints always go to SaaS
    if (this.isSaaSBackendEndpoint(endpoint)) return true;

    // Tool endpoints go to SaaS if not supported locally
    if (this.isToolEndpoint(endpoint)) {
      // For UI data endpoints, extract the endpoint name
      const endpointToCheck = this.extractEndpointName(endpoint);
      if (mode === "local" && (await requiresSignIn(endpointToCheck)))
        return true;
      const supportedLocally =
        await endpointAvailabilityService.isEndpointSupportedLocally(
          endpointToCheck,
          tauriBackendService.getBackendUrl(),
        );
      return !supportedLocally;
    }

    return false;
  }

  // Future enhancement: operation classification
  // private isSimpleOperation(operation: string): boolean {
  //   const simpleOperations = [
  //     'rotate',
  //     'merge',
  //     'split',
  //     'extract-pages',
  //     'remove-pages',
  //     'reorder-pages',
  //     'metadata',
  //   ];
  //   return simpleOperations.includes(operation);
  // }
}

export const operationRouter = OperationRouter.getInstance();
