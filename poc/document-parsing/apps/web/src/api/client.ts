import type { Capabilities, RunSettings, Sample, StirlingDocument } from "../types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail?: string,
  ) {
    super(message);
  }
}

async function readError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: string; detail?: string } | null;
  return new ApiError(body?.error ?? `Request failed (${res.status})`, res.status, body?.detail);
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as T;
}

export const fetchSamples = () => getJson<Sample[]>("/api/samples");
export const fetchCapabilities = () => getJson<Capabilities>("/api/capabilities");

const pdfCache = new Map<string, Promise<Uint8Array>>();

// Cached so thumbnails and the viewer share one download per sample.
export function fetchSamplePdf(id: string): Promise<Uint8Array> {
  let p = pdfCache.get(id);
  if (!p) {
    p = fetch(`/api/samples/${encodeURIComponent(id)}/pdf`).then(async (res) => {
      if (!res.ok) throw await readError(res);
      return new Uint8Array(await res.arrayBuffer());
    });
    p.catch(() => pdfCache.delete(id));
    pdfCache.set(id, p);
  }
  return p;
}

export function precomputedKeys(s: RunSettings): string[] {
  if (s.mode === "layout") return [`layout-${s.layoutModel}`, "layout"];
  return [s.mode];
}

export async function fetchPrecomputed(sampleId: string, s: RunSettings, signal?: AbortSignal): Promise<StirlingDocument | null> {
  for (const key of precomputedKeys(s)) {
    const res = await fetch(`/api/samples/${encodeURIComponent(sampleId)}/result/${key}`, { signal });
    if (res.ok) return (await res.json()) as StirlingDocument;
  }
  return null;
}

export function parseQuery(s: RunSettings): string {
  const q = new URLSearchParams({ mode: s.mode, runtime: "server" });
  if (s.mode === "layout" || s.mode === "auto") q.set("layoutModel", s.layoutModel);
  return q.toString();
}

export async function parseOnServer(bytes: Uint8Array, name: string, s: RunSettings, signal?: AbortSignal): Promise<StirlingDocument> {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: "application/pdf" }), name);
  const res = await fetch(`/api/parse?${parseQuery(s)}`, { method: "POST", body: form, signal });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as StirlingDocument;
}
