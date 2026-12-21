import { BASE_PATH } from "@editor/constants/app";
import { connectedServerBaseUrl } from "@editor/services/connectedServerBaseUrl";
import { connectionModeService } from "@editor/services/connectionModeService";
import { tauriBackendService } from "@editor/services/tauriBackendService";

const RESOLVE_TIMEOUT_MS = 15_000;

function resolvedBaseUrl(): string | null {
  const local = tauriBackendService.getBackendUrl();
  if (local) return `${local}/fonts`;
  const connected = connectedServerBaseUrl();
  return connected ? `${connected}/fonts` : null;
}

/**
 * Desktop font base. Tauri's getApiBaseUrl() is "" (the real base is dynamic),
 * so resolve per call: the bundled loopback backend when its port is known,
 * otherwise the connected server. The webview-origin fallback covers the window
 * before either resolves and non-Tauri contexts; desktop ships no TTFs there.
 */
export function getFontBaseUrl(): string {
  const resolved = resolvedBaseUrl();
  if (resolved) return resolved;
  if (typeof window === "undefined") {
    return `${BASE_PATH}/fonts`;
  }
  return `${window.location.origin}${BASE_PATH}/fonts`;
}

let pendingBase: Promise<string> | null = null;

/**
 * Resolves the real desktop font base once port discovery or the connected
 * server mode completes, with a timeout fallback so startup cannot hang.
 */
export function resolveFontBaseUrl(): Promise<string> {
  const ready = resolvedBaseUrl();
  if (ready) return Promise.resolve(ready);
  if (pendingBase) return pendingBase;

  let resolvePending!: (url: string) => void;
  const promise = new Promise<string>((resolve) => {
    resolvePending = resolve;
  });
  pendingBase = promise;
  let done = false;
  const cleanups: Array<() => void> = [];
  const finish = (url: string) => {
    if (done) return;
    done = true;
    for (const stop of cleanups) stop();
    if (pendingBase === promise) pendingBase = null;
    resolvePending(url);
  };
  const check = () => {
    const url = resolvedBaseUrl();
    if (url) finish(url);
  };
  const timer = setTimeout(() => finish(getFontBaseUrl()), RESOLVE_TIMEOUT_MS);
  cleanups.push(() => clearTimeout(timer));
  cleanups.push(tauriBackendService.subscribeToStatus(check));
  cleanups.push(connectionModeService.subscribeToModeChanges(check));
  check();
  return promise;
}
