import { ApiError } from "./client";

export interface PdfResult {
  pdf: string;
  bytes: number;
  [key: string]: unknown;
}

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string; detail?: string } | null;
    throw new ApiError(body?.error ?? `Request failed (${res.status})`, res.status, body?.detail);
  }
  return (await res.json()) as T;
}

// Engine feature call through the gateway: the PDF plus optional form fields and query.
export async function postFeature<T>(op: string, bytes: Uint8Array, name: string, fields: Record<string, string> = {}, query = ""): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("file", new Blob([bytes as BlobPart], { type: "application/pdf" }), name);
  return readJson<T>(await fetch(`/api/feature/${op}${query}`, { method: "POST", body: form }));
}

export async function postFeatureJson<T>(op: string, body: unknown): Promise<T> {
  return readJson<T>(await fetch(`/api/feature/${op}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
}

export async function fetchSampleResult<T>(sampleId: string, key: string): Promise<T | null> {
  const res = await fetch(`/api/samples/${encodeURIComponent(sampleId)}/result/${key}`);
  return res.ok ? ((await res.json()) as T) : null;
}

export const pdfBytes = (r: PdfResult): Uint8Array => Uint8Array.from(atob(r.pdf), (c) => c.charCodeAt(0));

export function downloadBytes(filename: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
