import type { Readable } from "node:stream";
import { HttpError } from "./httpError.js";

export interface ProxyRequest {
  engineUrl: string;
  /** Engine path, "/parse" by default. */
  path?: string;
  query: URLSearchParams;
  body: Readable | string;
  contentType: string;
  maxBytes: number;
  timeoutMs: number;
}

// Counts bytes as they stream so an oversized upload stops early instead of buffering.
async function* capped(body: Readable | string, maxBytes: number): AsyncGenerator<Uint8Array> {
  let seen = 0;
  for await (const chunk of typeof body === "string" ? [Buffer.from(body)] : body) {
    seen += (chunk as Uint8Array).byteLength;
    if (seen > maxBytes) throw new HttpError(413, "That PDF is over the upload limit");
    yield chunk as Uint8Array;
  }
}

async function engineError(res: Response): Promise<HttpError> {
  const text = await res.text().catch(() => "");
  let detail = text.slice(0, 500);
  try {
    const parsed = JSON.parse(text) as { detail?: unknown; error?: unknown };
    detail = String(parsed.detail ?? parsed.error ?? detail);
  } catch {
    // not JSON: keep the raw text
  }
  return new HttpError(res.status >= 500 ? 502 : res.status, `The model engine returned ${res.status}`, detail);
}

export async function proxyParse(req: ProxyRequest): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${req.engineUrl}${req.path ?? "/parse"}?${req.query.toString()}`, {
      method: "POST",
      headers: { "content-type": req.contentType },
      body: capped(req.body, req.maxBytes) as unknown as RequestInit["body"],
      duplex: "half",
      signal: AbortSignal.timeout(req.timeoutMs),
    } as RequestInit & { duplex: "half" });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const e = err as { name?: string; cause?: unknown };
    if (e?.cause instanceof HttpError) throw e.cause;
    if (e?.name === "TimeoutError") throw new HttpError(504, "The model engine took too long to answer");
    throw new HttpError(502, `Model engine not reachable at ${req.engineUrl}`, (err as Error)?.message);
  }
  if (!res.ok) throw await engineError(res);
  return res.json();
}
