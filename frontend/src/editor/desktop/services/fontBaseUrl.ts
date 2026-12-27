import { BASE_PATH } from "@editor/constants/app";
import { connectedServerBaseUrl } from "@editor/services/connectedServerBaseUrl";
import { tauriBackendService } from "@editor/services/tauriBackendService";

/**
 * Desktop font base. Tauri's getApiBaseUrl() is "" (the real base is dynamic),
 * so resolve per call: bundled backend in local mode, connected server in
 * saas/self-hosted mode, and only before either resolves fall back to the
 * webview origin where the bundled hot faces live.
 */
export function getFontBaseUrl(): string {
  const local = tauriBackendService.getBackendUrl();
  if (local) {
    return `${local}/fonts`;
  }
  const connected = connectedServerBaseUrl();
  if (connected) {
    return `${connected}/fonts`;
  }
  if (typeof window === "undefined") {
    return `${BASE_PATH}/fonts`;
  }
  return `${window.location.origin}${BASE_PATH}/fonts`;
}

export function subscribeToFontBaseUrl(
  listener: (baseUrl: string) => void,
): () => void {
  let last = getFontBaseUrl();
  return tauriBackendService.subscribeToStatus(() => {
    const next = getFontBaseUrl();
    if (next !== last) {
      last = next;
      listener(next);
    }
  });
}

// Must stay in sync with KEPT_BUNDLED_FONT_FILES in frontend/vite.config.ts.
const BUNDLED_FONT_FILES =
  /^(NotoSans-Regular|Liberation(Sans|Serif|Mono)-(Regular|Bold|Italic|BoldItalic)|DejaVuSans(-Bold|-Oblique|-BoldOblique)?)\.ttf$/;

export function getBundledFontUrl(file: string): string {
  if (typeof window === "undefined" || !BUNDLED_FONT_FILES.test(file)) {
    return file;
  }
  return `${window.location.origin}${BASE_PATH}/fonts/${file}`;
}
