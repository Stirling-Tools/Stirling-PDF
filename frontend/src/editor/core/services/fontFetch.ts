import { getFontBaseUrl } from "@editor/services/fontBaseUrl";
import { isFontBytes } from "@editor/services/fontMagic";

const bytesByUrl = new Map<string, Uint8Array>();
const pendingByUrl = new Map<string, Promise<Uint8Array | null>>();

/** Drops cached font bytes, e.g. when the backend behind a stable URL changes. */
export function clearFontFetchCache(): void {
  bytesByUrl.clear();
  pendingByUrl.clear();
}

/**
 * Loads one file from the backend's bundled font set (`/fonts/<file>`), or
 * null when it cannot be read. Web builds resolve the base from the API origin.
 */
export function fetchFontBytes(file: string): Promise<Uint8Array | null> {
  const url = `${getFontBaseUrl()}/${encodeURIComponent(file)}`;
  const cached = bytesByUrl.get(url);
  if (cached) return Promise.resolve(cached);
  const pending = pendingByUrl.get(url);
  if (pending) return pending;
  const job = (async () => {
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!isFontBytes(bytes)) return null;
      bytesByUrl.set(url, bytes);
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
