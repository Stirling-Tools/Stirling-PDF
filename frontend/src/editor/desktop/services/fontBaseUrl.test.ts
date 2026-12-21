// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getFontBaseUrl,
  resolveFontBaseUrl,
} from "@editor/services/fontBaseUrl";
import { BASE_PATH } from "@editor/constants/app";
import { connectedServerBaseUrl } from "@editor/services/connectedServerBaseUrl";
import { tauriBackendService } from "@editor/services/tauriBackendService";

const statusListeners = new Set<() => void>();
const modeListeners = new Set<() => void>();
vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {
    getBackendUrl: vi.fn(),
    subscribeToStatus: (listener: () => void) => {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
  },
}));
vi.mock("@editor/services/connectedServerBaseUrl", () => ({
  connectedServerBaseUrl: vi.fn(),
}));
vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: {
    subscribeToModeChanges: (listener: () => void) => {
      modeListeners.add(listener);
      return () => {
        modeListeners.delete(listener);
      };
    },
  },
}));

const getBackendUrl = vi.mocked(tauriBackendService.getBackendUrl);
const getConnectedServerBaseUrl = vi.mocked(connectedServerBaseUrl);

beforeEach(() => {
  getBackendUrl.mockReturnValue(null);
  getConnectedServerBaseUrl.mockReturnValue("");
  statusListeners.clear();
  modeListeners.clear();
});

describe("desktop getFontBaseUrl", () => {
  it("loads fonts from the bundled backend in local mode", () => {
    getBackendUrl.mockReturnValue("http://127.0.0.1:54321");
    expect(getFontBaseUrl()).toBe("http://127.0.0.1:54321/fonts");
  });

  it("loads fonts from the connected server in saas/self-hosted mode", () => {
    getConnectedServerBaseUrl.mockReturnValue("https://pdf.example.test");
    expect(getFontBaseUrl()).toBe("https://pdf.example.test/fonts");
  });

  it("prefers the bundled backend when both bases are available", () => {
    getBackendUrl.mockReturnValue("http://127.0.0.1:54321");
    getConnectedServerBaseUrl.mockReturnValue("https://pdf.example.test");
    expect(getFontBaseUrl()).toBe("http://127.0.0.1:54321/fonts");
  });

  it("waits for backend discovery before resolving the base", async () => {
    const pending = resolveFontBaseUrl();
    getBackendUrl.mockReturnValue("http://127.0.0.1:54321");
    statusListeners.forEach((listener) => listener());
    await expect(pending).resolves.toBe("http://127.0.0.1:54321/fonts");
  });

  it("resolves when the connection mode reveals a server base", async () => {
    const pending = resolveFontBaseUrl();
    getConnectedServerBaseUrl.mockReturnValue("https://pdf.example.test");
    modeListeners.forEach((listener) => listener());
    await expect(pending).resolves.toBe("https://pdf.example.test/fonts");
  });

  it("falls back to the webview origin before any backend resolves", () => {
    vi.stubGlobal("window", {
      location: { origin: "http://tauri.localhost" },
    });
    try {
      expect(getFontBaseUrl()).toBe(`http://tauri.localhost${BASE_PATH}/fonts`);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
