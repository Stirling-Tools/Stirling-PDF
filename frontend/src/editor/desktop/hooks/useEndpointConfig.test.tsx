// @vitest-environment jsdom
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { TestQueryProvider } from "@editor/tests/utils/TestQueryProvider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  useEndpointEnabled,
  useMultipleEndpointsEnabled,
} from "@editor/hooks/useEndpointConfig";
import apiClient from "@editor/services/apiClient";
import { useConversionCloudStatus } from "@editor/hooks/useConversionCloudStatus";

/**
 * Characterisation tests for the desktop endpoint-availability hooks. They
 * assert observable behaviour through the shared apiClient + services boundary,
 * so the same contract holds before and after the TanStack Query conversion:
 * the optimistic-enabled default, the loading hold while the backend is not
 * ready, SaaS-mode optimism, the fail-closed-locally fallback, the legacy 400
 * retry, and the self-hosted-offline local check.
 */

// Stable t: the real useTranslation returns a stable reference, and the hook
// deps its fetch callbacks on it — a fresh t each render would loop forever.
const t = (_k: string, fallback?: string) => fallback;
const translation = { t };
vi.mock("react-i18next", () => ({
  useTranslation: () => translation,
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@editor/i18n", () => ({
  default: { t: (_k: string, fallback?: string) => fallback ?? _k },
}));

// --- apiClient: one get() that dispatches on URL ---
vi.mock("@editor/services/apiClient", () => ({
  default: { get: vi.fn() },
}));
// Cast to a plain mock: the real get() is the tauri-http signature, but the
// tests only need { data } back.
const mockGet = apiClient.get as unknown as Mock;

// --- connection mode ---
let mode: "saas" | "selfhosted" | "local" = "saas";
let localProcessingOnly = false;
vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: {
    getCachedLocalProcessingOnly: () => localProcessingOnly,
    subscribeToModeChanges: () => () => {},
    getCurrentMode: () => Promise.resolve(mode),
    getCurrentConfig: () =>
      Promise.resolve({
        mode,
        server_config: null,
        lock_connection_mode: false,
        local_processing_only: localProcessingOnly,
      }),
  },
}));

// --- tauri backend: a mutable status + change listeners (no replay on subscribe) ---
let backendStatus: "stopped" | "starting" | "healthy" | "unhealthy" = "healthy";
let backendUrl: string | null = "http://127.0.0.1:8080";
const backendListeners = new Set<(s: string) => void>();
vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {
    get isOnline() {
      return backendStatus === "healthy";
    },
    getBackendUrl: () => backendUrl,
    subscribeToStatus: (listener: (s: string) => void) => {
      backendListeners.add(listener);
      return () => backendListeners.delete(listener);
    },
  },
}));
function setBackendStatus(next: typeof backendStatus) {
  backendStatus = next;
  act(() => backendListeners.forEach((l) => l(next)));
}

// --- self-hosted monitor: replays state on subscribe, matching the real one ---
let selfHostedStatus: "idle" | "checking" | "online" | "offline" = "online";
const selfHostedListeners = new Set<(s: { status: string }) => void>();
vi.mock("@editor/services/selfHostedServerMonitor", () => ({
  selfHostedServerMonitor: {
    getSnapshot: () => ({
      status: selfHostedStatus,
      isOnline: selfHostedStatus === "online",
      serverUrl: null,
    }),
    subscribe: (listener: (s: { status: string }) => void) => {
      selfHostedListeners.add(listener);
      listener({ status: selfHostedStatus });
      return () => selfHostedListeners.delete(listener);
    },
  },
}));
function setSelfHostedStatus(next: typeof selfHostedStatus) {
  selfHostedStatus = next;
  act(() =>
    selfHostedListeners.forEach((l) => l({ status: selfHostedStatus })),
  );
}

// --- local-support probe used only on the self-hosted-offline path ---
const mockLocalSupport = vi.fn();
vi.mock("@editor/services/endpointAvailabilityService", () => ({
  endpointAvailabilityService: {
    isEndpointSupportedLocally: (endpoint: string, url: string | null) =>
      mockLocalSupport(endpoint, url),
  },
}));

const NONE: string[] = [];
const NARROW = ["merge"];
const WIDE = ["merge", "ocr", "compress"];

function appConfig(dependenciesReady: boolean) {
  return { data: { dependenciesReady } };
}
function availability(map: Record<string, { enabled: boolean }>) {
  return { data: map };
}

beforeEach(() => {
  vi.clearAllMocks();
  localProcessingOnly = false;
  mode = "saas";
  backendStatus = "healthy";
  backendUrl = "http://127.0.0.1:8080";
  selfHostedStatus = "online";
  backendListeners.clear();
  selfHostedListeners.clear();
});

describe("managed document privacy", () => {
  it("offers local tools immediately, then removes unsupported tools without SaaS fallback", async () => {
    localProcessingOnly = true;
    mockLocalSupport.mockImplementation(
      async (endpoint: string) => endpoint === "merge",
    );
    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge", "ocr", "timestamp-pdf"]),
      { wrapper: TestQueryProvider },
    );
    expect(result.current.endpointStatus.ocr).toBe(true);
    expect(result.current.endpointStatus["timestamp-pdf"]).toBe(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.endpointStatus).toEqual({
      merge: true,
      ocr: false,
      "timestamp-pdf": false,
    });
    expect(mockGet).not.toHaveBeenCalled();
  });
  it("offers local conversions while the backend is starting", () => {
    localProcessingOnly = true;
    backendStatus = "starting";
    const { result } = renderHook(() => useEndpointEnabled("pdf-to-word"), {
      wrapper: TestQueryProvider,
    });
    expect(result.current.enabled).toBe(true);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it.each(["saas", "selfhosted"] as const)(
    "shows tools during %s startup and updates conversion formats without refreshing",
    async (connectionMode) => {
      mode = connectionMode;
      selfHostedStatus = connectionMode === "selfhosted" ? "offline" : "online";
      localProcessingOnly = true;
      backendStatus = "starting";
      mockLocalSupport.mockImplementation(
        async (endpoint: string) =>
          endpoint === "merge" || endpoint === "pdf-to-img",
      );
      const { result } = renderHook(
        () => ({
          tools: useMultipleEndpointsEnabled(["merge", "timestamp-pdf"]),
          conversions: useConversionCloudStatus(),
        }),
        { wrapper: TestQueryProvider },
      );
      expect(result.current.tools.endpointStatus.merge).toBe(true);
      expect(result.current.tools.endpointStatus["timestamp-pdf"]).toBe(false);
      expect(result.current.conversions.availability["pdf-png"]).toBe(true);
      await act(async () => {});
      expect(mockLocalSupport).not.toHaveBeenCalled();

      setBackendStatus("healthy");
      await waitFor(() =>
        expect(result.current.conversions.availability["pdf-docx"]).toBe(false),
      );
      expect(result.current.tools.endpointStatus.merge).toBe(true);
      expect(result.current.conversions.availability["pdf-png"]).toBe(true);
      expect(
        Object.values(result.current.conversions.cloudStatus),
      ).not.toContain(true);
      expect(mockGet).not.toHaveBeenCalled();
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("desktop useMultipleEndpointsEnabled", () => {
  it("projects a fetched availability map once dependencies are ready", async () => {
    mode = "local";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve(
        availability({ merge: { enabled: true }, ocr: { enabled: false } }),
      );
    });

    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge", "ocr"]),
      { wrapper: TestQueryProvider },
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.endpointStatus).toEqual({ merge: true, ocr: false });
    // Once, not twice: the readiness effect must not invalidate on mount.
    const availabilityCalls = mockGet.mock.calls.filter((c) =>
      String(c[0]).includes("endpoints-availability"),
    );
    expect(availabilityCalls).toHaveLength(1);
  });

  it("marks locally-disabled endpoints available in SaaS mode", async () => {
    mode = "saas";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve(availability({ ocr: { enabled: false } }));
    });

    const { result } = renderHook(() => useMultipleEndpointsEnabled(["ocr"]), {
      wrapper: TestQueryProvider,
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    // SaaS routing covers it even though the local backend disabled it.
    expect(result.current.endpointStatus.ocr).toBe(true);
  });

  it.each(["local", "saas"] as const)(
    "gates endpoints that need an account on sign-in in %s mode",
    async (current) => {
      mode = current;
      mockGet.mockImplementation((url: string) => {
        if (url.includes("app-config")) return Promise.resolve(appConfig(true));
        return Promise.resolve(
          availability({
            "file-to-pdf": { enabled: true },
            "pdf-to-word": { enabled: true },
            merge: { enabled: true },
          }),
        );
      });

      const { result } = renderHook(
        () =>
          useMultipleEndpointsEnabled(["file-to-pdf", "pdf-to-word", "merge"]),
        { wrapper: TestQueryProvider },
      );

      await waitFor(() => expect(result.current.loading).toBe(false));
      const signedIn = current !== "local";
      expect(result.current.endpointStatus).toEqual({
        "file-to-pdf": signedIn,
        "pdf-to-word": signedIn,
        merge: true,
      });
    },
  );

  it("fails closed for un-fetchable endpoints outside SaaS mode", async () => {
    mode = "local";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.reject(new Error("network"));
    });

    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge"]),
      {
        wrapper: TestQueryProvider,
      },
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.endpointStatus.merge).toBe(false);
  });

  it("retries the legacy query-param form when the server rejects the bare call", async () => {
    mode = "local";
    let sawLegacy = false;
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      if (url.includes("endpoints=")) {
        sawLegacy = true;
        return Promise.resolve(availability({ merge: { enabled: true } }));
      }
      return Promise.reject({
        isAxiosError: true,
        response: { status: 400 },
      });
    });

    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge"]),
      {
        wrapper: TestQueryProvider,
      },
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(sawLegacy).toBe(true);
    expect(result.current.endpointStatus.merge).toBe(true);
  });

  it("checks the local backend directly when the self-hosted server is offline", async () => {
    mode = "selfhosted";
    selfHostedStatus = "offline";
    mockLocalSupport.mockImplementation((endpoint: string) =>
      Promise.resolve(endpoint === "merge"),
    );

    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge", "ocr"]),
      { wrapper: TestQueryProvider },
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.endpointStatus).toEqual({ merge: true, ocr: false });
    // The remote availability endpoint is never called on this path.
    expect(mockGet).not.toHaveBeenCalledWith(
      expect.stringContaining("endpoints-availability"),
      expect.anything(),
    );
  });

  it("holds loading while the backend is not online, without fetching", async () => {
    backendStatus = "starting";
    selfHostedStatus = "online"; // not the offline branch
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve(availability({ merge: { enabled: true } }));
    });

    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge"]),
      {
        wrapper: TestQueryProvider,
      },
    );

    // useQuickNavToolReasons gates a memo on this: it must stay true (not flip
    // to an empty answer) until a real result lands.
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.loading).toBe(true);
    expect(mockGet).not.toHaveBeenCalledWith(
      expect.stringContaining("endpoints-availability"),
      expect.anything(),
    );
  });

  it("fetches once the backend reports healthy", async () => {
    backendStatus = "starting";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve(availability({ merge: { enabled: true } }));
    });

    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge"]),
      {
        wrapper: TestQueryProvider,
      },
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.loading).toBe(true);

    setBackendStatus("healthy");

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.endpointStatus.merge).toBe(true);
  });

  it("swaps local-check results for remote availability when the server returns", async () => {
    mode = "selfhosted";
    selfHostedStatus = "offline";
    mockLocalSupport.mockResolvedValue(false); // offline: nothing supported locally
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve(availability({ merge: { enabled: true } }));
    });

    const { result } = renderHook(
      () => useMultipleEndpointsEnabled(["merge"]),
      {
        wrapper: TestQueryProvider,
      },
    );
    await waitFor(() =>
      expect(result.current.endpointStatus.merge).toBe(false),
    );

    // Server comes back: the hook must re-resolve against the remote, not sit
    // on the stale offline answer.
    setSelfHostedStatus("online");
    await waitFor(() => expect(result.current.endpointStatus.merge).toBe(true));
  });

  it("resolves each consumer's own endpoints when they ask for disjoint sets", async () => {
    // The offline path resolves only the endpoints it is handed. If consumers
    // shared one cache entry, the second would project endpoints nobody
    // checked and read them as available.
    mode = "selfhosted";
    selfHostedStatus = "offline";
    mockLocalSupport.mockImplementation((endpoint: string) =>
      Promise.resolve(endpoint === "merge"),
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => ({
        narrow: useMultipleEndpointsEnabled(NARROW),
        wide: useMultipleEndpointsEnabled(WIDE),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.wide.loading).toBe(false));

    // ocr and compress were genuinely probed and are unsupported locally.
    expect(result.current.wide.endpointStatus).toEqual({
      merge: true,
      ocr: false,
      compress: false,
    });
    expect(mockLocalSupport).toHaveBeenCalledWith("ocr", expect.anything());
    expect(mockLocalSupport).toHaveBeenCalledWith(
      "compress",
      expect.anything(),
    );
  });

  it("reports nothing loading when asked for no endpoints", async () => {
    // Stable reference: the current hook keys effects on the array identity.
    const { result } = renderHook(() => useMultipleEndpointsEnabled(NONE), {
      wrapper: TestQueryProvider,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.endpointStatus).toEqual({});
    expect(mockGet).not.toHaveBeenCalled();
  });
});

describe("desktop useEndpointEnabled", () => {
  it("starts optimistically enabled before any answer", () => {
    mode = "local";
    mockGet.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useEndpointEnabled("merge"), {
      wrapper: TestQueryProvider,
    });
    // Tools must not flash disabled while the backend boots.
    expect(result.current.enabled).toBe(true);
  });

  it("reflects a locally-enabled endpoint", async () => {
    mode = "local";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve({ data: true });
    });
    const { result } = renderHook(() => useEndpointEnabled("merge"), {
      wrapper: TestQueryProvider,
    });
    await waitFor(() => expect(result.current.enabled).toBe(true));
  });

  it("disables a locally-disabled endpoint outside SaaS mode", async () => {
    mode = "local";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve({ data: false });
    });
    const { result } = renderHook(() => useEndpointEnabled("merge"), {
      wrapper: TestQueryProvider,
    });
    await waitFor(() => expect(result.current.enabled).toBe(false));
  });

  it("keeps a locally-disabled endpoint enabled in SaaS mode", async () => {
    mode = "saas";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve({ data: false });
    });
    const { result } = renderHook(() => useEndpointEnabled("merge"), {
      wrapper: TestQueryProvider,
    });
    // Stays enabled: it will route to the SaaS backend.
    await new Promise((r) => setTimeout(r, 0));
    await waitFor(() => expect(result.current.enabled).toBe(true));
  });
});

// url-to-pdf is opt-in and security-sensitive, so it is the one endpoint that
// must not get the optimistic-enabled default or the SaaS-availability override.
describe("desktop useEndpointEnabled: url-to-pdf explicit enablement", () => {
  it("stays hidden instead of optimistically enabled while unresolved", () => {
    mode = "saas";
    mockGet.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useEndpointEnabled("url-to-pdf"), {
      wrapper: TestQueryProvider,
    });
    expect(result.current.enabled).toBe(null);
    expect(result.current.loading).toBe(true);
  });

  it("does not override a disabled status with SaaS availability", async () => {
    mode = "saas";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.resolve({ data: false });
    });
    const { result } = renderHook(() => useEndpointEnabled("url-to-pdf"), {
      wrapper: TestQueryProvider,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(false);
  });

  it("stays hidden and surfaces the error after a failed check in SaaS mode", async () => {
    mode = "saas";
    mockGet.mockImplementation((url: string) => {
      if (url.includes("app-config")) return Promise.resolve(appConfig(true));
      return Promise.reject(new Error("offline"));
    });
    const { result } = renderHook(() => useEndpointEnabled("url-to-pdf"), {
      wrapper: TestQueryProvider,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(false);
    expect(result.current.error).toBe("offline");
  });
});
