import { BASE_PATH } from "@editor/constants/app";
import { connectedServerBaseUrl } from "@editor/services/connectedServerBaseUrl";
import { tauriBackendService } from "@editor/services/tauriBackendService";

/**
 * Desktop font base. Tauri's getApiBaseUrl() is "" (the real base is dynamic),
 * so resolve per call: bundled backend in local mode, connected server in
 * saas/self-hosted mode. The webview-origin fallback covers the window before
 * either backend resolves and non-Tauri contexts; desktop ships no TTFs there.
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
