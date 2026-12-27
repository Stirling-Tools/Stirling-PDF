import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getBundledFontUrl,
  getFontBaseUrl,
  subscribeToFontBaseUrl,
} from "@editor/services/fontBaseUrl";
import { BASE_PATH } from "@editor/constants/app";
import { connectedServerBaseUrl } from "@editor/services/connectedServerBaseUrl";
import { tauriBackendService } from "@editor/services/tauriBackendService";

const listeners = vi.hoisted(() => new Set<() => void>());

vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {
    getBackendUrl: vi.fn(),
    subscribeToStatus: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  },
}));
vi.mock("@editor/services/connectedServerBaseUrl", () => ({
  connectedServerBaseUrl: vi.fn(),
}));

const getBackendUrl = vi.mocked(tauriBackendService.getBackendUrl);
const getConnectedServerBaseUrl = vi.mocked(connectedServerBaseUrl);

beforeEach(() => {
  listeners.clear();
  getBackendUrl.mockReturnValue(null);
  getConnectedServerBaseUrl.mockReturnValue("");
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

  it("notifies subscribers only when the resolved backend base changes", () => {
    getBackendUrl.mockReturnValue("http://127.0.0.1:41001");
    const onChange = vi.fn();
    const unsubscribe = subscribeToFontBaseUrl(onChange);

    for (const listener of listeners) listener();
    expect(onChange).not.toHaveBeenCalled();

    getBackendUrl.mockReturnValue("http://127.0.0.1:42002");
    for (const listener of listeners) listener();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("http://127.0.0.1:42002/fonts");

    unsubscribe();
    getBackendUrl.mockReturnValue("http://127.0.0.1:43003");
    for (const listener of listeners) listener();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("loads bundled hot faces from the webview origin and leaves trimmed faces relative", () => {
    vi.stubGlobal("window", {
      location: { origin: "tauri://localhost" },
    });
    try {
      expect(getBundledFontUrl("LiberationSans-Regular.ttf")).toBe(
        `tauri://localhost${BASE_PATH}/fonts/LiberationSans-Regular.ttf`,
      );
      expect(getBundledFontUrl("NotoSans-Regular.ttf")).toBe(
        `tauri://localhost${BASE_PATH}/fonts/NotoSans-Regular.ttf`,
      );
      expect(getBundledFontUrl("DejaVuSans-BoldOblique.ttf")).toBe(
        `tauri://localhost${BASE_PATH}/fonts/DejaVuSans-BoldOblique.ttf`,
      );
      expect(getBundledFontUrl("NotoSansJP-Regular.ttf")).toBe(
        "NotoSansJP-Regular.ttf",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
