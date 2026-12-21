import { fetch } from "@tauri-apps/plugin-http";
import { resolveFontBaseUrl } from "@editor/services/fontBaseUrl";
import { isFontBytes } from "@editor/services/fontMagic";

const bytesByUrl = new Map<string, Uint8Array>();
const pendingByUrl = new Map<string, Promise<Uint8Array | null>>();
let cacheGeneration = 0;

/** Drops cached font bytes, e.g. when the backend behind a stable URL changes. */
export function clearFontFetchCache(): void {
  cacheGeneration++;
  bytesByUrl.clear();
  pendingByUrl.clear();
}

/**
 * Desktop shadow: font files are fetched through Tauri's native HTTP client so
 * a connected self-hosted server need not allow the webview origin in CORS.
 * TLS verification stays enabled; a font that cannot be authenticated is not
 * safe to embed in edited documents or reports.
 */
export async function fetchFontBytes(file: string): Promise<Uint8Array | null> {
  const base = await resolveFontBaseUrl();
  const url = `${base}/${encodeURIComponent(file)}`;
  const cached = bytesByUrl.get(url);
  if (cached) return Promise.resolve(cached);
  const pending = pendingByUrl.get(url);
  if (pending) return pending;
  const generation = cacheGeneration;
  const job = (async () => {
    try {
      const response = await fetch(url, { method: "GET" });
      if (!response.ok) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!isFontBytes(bytes)) return null;
      if (generation === cacheGeneration) bytesByUrl.set(url, bytes);
      return bytes;
    } catch {
      return null;
    }
  })().finally(() => {
    if (pendingByUrl.get(url) === job) pendingByUrl.delete(url);
  });
  pendingByUrl.set(url, job);
  return job;
}
