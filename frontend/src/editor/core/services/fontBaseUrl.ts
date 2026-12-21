import { getApiBaseUrl } from "@editor/services/apiClientConfig";
import { BASE_PATH } from "@editor/constants/app";

/**
 * Base URL for the PDFium fallback fonts. The backend serves the TrueType set
 * from the JAR at /fonts/**, so the frontend bundle carries no copy of it. The
 * API base already includes any context-path prefix.
 *
 * Must stay absolute: the engine resolves it inside a blob-based worker, where
 * a root-relative path would resolve against the blob URL and fail to load.
 */
export function getFontBaseUrl(): string {
  // A runtime override of "/" is explicit; the committed build default "/" is
  // not, and still needs BASE_PATH under a static subpath deployment.
  const runtimeOverride =
    typeof window !== "undefined"
      ? window.STIRLING_PDF_API_BASE_URL
      : undefined;
  const configured = runtimeOverride
    ? runtimeOverride
    : (() => {
        const api = getApiBaseUrl();
        return api && api !== "/" ? api : BASE_PATH;
      })();
  const apiBase = configured.replace(/\/+$/, "");
  if (/^https?:\/\//i.test(apiBase)) {
    return `${apiBase}/fonts`;
  }
  if (typeof window === "undefined") {
    // No origin to resolve against; a root-relative path is still usable.
    return `${apiBase.startsWith("/") ? apiBase : `/${apiBase}`}/fonts`;
  }
  // Resolve against the origin so a slashless base ("api") stays a path under
  // the host instead of gluing onto the hostname ("https://hostapi").
  const resolved = new URL(apiBase, `${window.location.origin}/`);
  return `${resolved.origin}${resolved.pathname.replace(/\/$/, "")}/fonts`;
}

/** Web builds know their base synchronously; this matches the desktop async seam. */
export function resolveFontBaseUrl(): Promise<string> {
  return Promise.resolve(getFontBaseUrl());
}
