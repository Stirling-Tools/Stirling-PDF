import { useEffect, useState } from "react";
import { getLocalFontFallbackConfig } from "@editor/services/pdfiumFontFallback";
import { connectedServerBaseUrl } from "@editor/services/connectedServerBaseUrl";
import { connectionModeService } from "@editor/services/connectionModeService";
import { tauriBackendService } from "@editor/services/tauriBackendService";

const RESOLVE_TIMEOUT_MS = 15_000;

function resolvedConfig() {
  if (!tauriBackendService.getBackendUrl() && !connectedServerBaseUrl()) {
    return null;
  }
  return getLocalFontFallbackConfig();
}

/**
 * Desktop shadow: the font base depends on backend port discovery, which may
 * finish after the viewer mounts. The worker engine clones its config at
 * creation, so returning the webview-origin config early would freeze the
 * wrong base in. Return null until a backend URL resolves (the engine hook
 * waits), with a timeout fallback so a failed discovery still lets the viewer
 * start.
 */
export function useFontFallbackConfig() {
  const [config, setConfig] = useState(() => resolvedConfig());

  useEffect(() => {
    const update = () => {
      const next = resolvedConfig();
      if (!next) return;
      setConfig((current) =>
        current && current.baseUrl === next.baseUrl ? current : next,
      );
    };
    const timer = setTimeout(() => {
      setConfig((current) => current ?? getLocalFontFallbackConfig());
    }, RESOLVE_TIMEOUT_MS);
    update();
    const unsubscribe = tauriBackendService.subscribeToStatus(update);
    const unsubscribeMode =
      connectionModeService.subscribeToModeChanges(update);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      unsubscribeMode();
    };
  }, []);

  return config;
}
