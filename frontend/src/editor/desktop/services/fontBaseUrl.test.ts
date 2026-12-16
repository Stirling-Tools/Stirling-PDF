import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFontBaseUrl } from "@editor/services/fontBaseUrl";
import { BASE_PATH } from "@editor/constants/app";
import { connectedServerBaseUrl } from "@editor/services/connectedServerBaseUrl";
import { tauriBackendService } from "@editor/services/tauriBackendService";

vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: { getBackendUrl: vi.fn() },
}));
vi.mock("@editor/services/connectedServerBaseUrl", () => ({
  connectedServerBaseUrl: vi.fn(),
}));

const getBackendUrl = vi.mocked(tauriBackendService.getBackendUrl);
const getConnectedServerBaseUrl = vi.mocked(connectedServerBaseUrl);

beforeEach(() => {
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
});
