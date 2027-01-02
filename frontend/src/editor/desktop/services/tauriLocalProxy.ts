import { invoke } from "@tauri-apps/api/core";
import { connectionModeService } from "@editor/services/connectionModeService";

// Fast path for binary traffic to the bundled backend or configured self-hosted
// server: moves raw bytes via a Rust command instead of plugin-http's per-byte
// number-array IPC (~3.5x size bloat, which overflows V8 arrays on large files).
// See src-tauri/src/commands/local_proxy.rs.
//
// A transport-level failure trips a session-wide circuit breaker and all
// subsequent requests fall back to plugin-http transparently.
let fastTransportUnavailable = false;

// Trip the circuit breaker so the rest of the session uses plugin-http.
export function markFastTransportUnavailable(): void {
  fastTransportUnavailable = true;
}

export function resetFastTransportForTests(): void {
  fastTransportUnavailable = false;
}

function isLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    let host = parsed.hostname.toLowerCase();
    // URL.hostname wraps IPv6 literals in brackets; strip them to compare.
    if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
    return (
      host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host) // 127.0.0.0/8 loopback range
    );
  } catch {
    return false;
  }
}

function isWithinConfiguredServer(url: string, serverUrl: string | null | undefined): boolean {
  if (!serverUrl) return false;
  try {
    const target = new URL(url);
    const base = new URL(serverUrl.trim());
    if ((target.protocol !== "http:" && target.protocol !== "https:") || target.origin !== base.origin) {
      return false;
    }
    const prefix = base.pathname.replace(/\/+$/, "");
    return prefix === "" || target.pathname === prefix || target.pathname.startsWith(`${prefix}/`);
  } catch {
    return false;
  }
}

function configuredSelfHostedServerUrl(): string | null {
  if (connectionModeService.getCachedMode?.() !== "selfhosted") return null;
  return connectionModeService.getCachedServerConfig?.()?.url ?? null;
}

/**
 * Whether a request should use the raw-bytes Rust proxy fast path.
 *
 * Only requests to the bundled loopback backend or configured self-hosted
 * server that actually move a binary payload qualify: a binary upload
 * (FormData) or a binary download (blob/arraybuffer response). Everything else
 * — cloud/other remote requests, JSON/GET calls, anything with no binary
 * payload — returns false and stays on the normal plugin-http path untouched.
 */
export function shouldUseFastLocalTransport(url: string, responseType: string | undefined, data: unknown): boolean {
  if (fastTransportUnavailable) return false;
  if (!isLoopbackUrl(url) && !isWithinConfiguredServer(url, configuredSelfHostedServerUrl())) {
    return false;
  }
  const hasBinaryUpload = typeof FormData !== "undefined" && data instanceof FormData;
  const wantsBinaryDownload = responseType === "blob" || responseType === "arraybuffer";
  return hasBinaryUpload || wantsBinaryDownload;
}

interface ProxyResponseMeta {
  status: number;
  statusText: string;
  headers: [string, string][];
}

// Statuses that must carry a null body (per the fetch spec). 1xx are excluded:
// the Response constructor only accepts 200–599, and they never reach here.
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

// Headers describing the ORIGINAL transfer encoding/length. They're meaningless
// (and can mismatch) once the bytes are handed to a fresh Response, which
// recomputes them — so strip them when reconstructing.
const STRIP_RESPONSE_HEADERS = new Set(["content-length", "content-encoding", "transfer-encoding"]);

const PROXY_NETWORK_ERROR_PREFIX = "proxy_local_pdf_request: network: ";
const PROXY_TRANSPORT_ERROR_PREFIX = "proxy_local_pdf_request: transport: ";

/**
 * Thrown when the fast-path IPC transport itself cannot be used (missing or
 * disallowed command, rejected request frame, or malformed response frame).
 * Ordinary remote network errors do not throw this class so they propagate
 * without disabling the fast path.
 */
export class ProxyTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProxyTransportError";
  }
}

export function isProxyTransportError(error: unknown): boolean {
  return error instanceof ProxyTransportError;
}

function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
}

function isUnusableIpcMessage(message: string): boolean {
  if (message.startsWith(PROXY_TRANSPORT_ERROR_PREFIX)) return true;
  if (message.startsWith("proxy_local_pdf_request:")) return true;
  const lower = message.toLowerCase();
  return (
    (lower.includes("proxy_local_pdf_request") &&
      (lower.includes("not found") ||
        lower.includes("not allowed") ||
        lower.includes("unknown command") ||
        lower.includes("permission"))) ||
    lower.includes("__tauri_internals__") ||
    lower.includes("reading 'invoke'")
  );
}

function classifyInvokeError(error: unknown): Error {
  if (error instanceof DOMException && error.name === "AbortError") {
    return error;
  }
  const message = errorMessage(error);
  if (message.startsWith(PROXY_NETWORK_ERROR_PREFIX)) {
    return new Error(message.slice(PROXY_NETWORK_ERROR_PREFIX.length));
  }
  if (isUnusableIpcMessage(message)) {
    const detail = message.startsWith(PROXY_TRANSPORT_ERROR_PREFIX)
      ? message.slice(PROXY_TRANSPORT_ERROR_PREFIX.length)
      : message;
    return new ProxyTransportError(detail);
  }
  return error instanceof Error ? error : new Error(message);
}

function decodeProxyResponse(respBuf: unknown): Response {
  if (!(respBuf instanceof ArrayBuffer) || respBuf.byteLength < 4) {
    throw new ProxyTransportError("malformed proxy response frame");
  }
  const respBytes = new Uint8Array(respBuf);
  const metaLen = new DataView(respBuf).getUint32(0, false);
  const metaEnd = 4 + metaLen;
  if (metaEnd > respBytes.byteLength) {
    throw new ProxyTransportError("truncated proxy response frame");
  }

  try {
    const respMeta: ProxyResponseMeta = JSON.parse(new TextDecoder().decode(respBytes.subarray(4, metaEnd)));
    if (!respMeta || typeof respMeta.status !== "number" || !Array.isArray(respMeta.headers)) {
      throw new ProxyTransportError("invalid proxy response metadata");
    }
    const respBody = respBytes.subarray(metaEnd);
    const responseHeaders = respMeta.headers.filter(([name]) => !STRIP_RESPONSE_HEADERS.has(name.toLowerCase()));

    return new Response(NULL_BODY_STATUSES.has(respMeta.status) ? null : respBody, {
      status: respMeta.status,
      statusText: respMeta.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    if (error instanceof ProxyTransportError) throw error;
    throw new ProxyTransportError(`malformed proxy response frame: ${errorMessage(error)}`);
  }
}

/**
 * Send a request to the localhost backend via the raw-bytes Rust proxy and
 * return a standard `Response`, so all downstream handling in tauriHttpClient
 * (status checks, body parsing per responseType, response interceptors) is
 * identical to the normal fetch path.
 *
 * Frame layout (both directions): [u32 BE meta_len][meta JSON][raw body].
 */
export async function fetchViaLocalProxy(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: BodyInit | undefined,
  signal?: AbortSignal,
): Promise<Response> {
  if (signal?.aborted) throw abortError();

  // Normalise the body to raw bytes. Using Request also generates the correct
  // multipart Content-Type (with boundary) for FormData, matching what the
  // browser/native fetch would otherwise send.
  const outHeaders: Record<string, string> = { ...headers };
  let bodyBytes = new Uint8Array(0);
  if (body !== undefined) {
    const probe = new Request("http://localhost/", { method: "POST", body });
    bodyBytes = new Uint8Array(await probe.arrayBuffer());
    // Adopt the probe's Content-Type ONLY when the caller didn't set one. This
    // captures the multipart boundary for FormData (executeRequest deletes the
    // header for FormData) without clobbering an explicit type such as
    // application/json that the caller already set on a JSON body.
    const hasContentType = Object.keys(outHeaders).some((h) => h.toLowerCase() === "content-type");
    const contentType = probe.headers.get("content-type");
    if (contentType && !hasContentType) {
      outHeaders["Content-Type"] = contentType;
    }
  }

  if (signal?.aborted) throw abortError();

  const metaBytes = new TextEncoder().encode(JSON.stringify({ method, url, headers: Object.entries(outHeaders) }));

  const frame = new Uint8Array(4 + metaBytes.length + bodyBytes.length);
  new DataView(frame.buffer).setUint32(0, metaBytes.length, false);
  frame.set(metaBytes, 4);
  frame.set(bodyBytes, 4 + metaBytes.length);

  let respBuf: ArrayBuffer;
  try {
    const invokePromise = invoke<ArrayBuffer>("proxy_local_pdf_request", frame);
    // The Rust command can't be cancelled mid-flight, but honour the signal on
    // the JS side so an abort unblocks the caller (the discarded result is GC'd).
    respBuf = signal
      ? await new Promise<ArrayBuffer>((resolve, reject) => {
          const onAbort = () => reject(abortError());
          signal.addEventListener("abort", onAbort, { once: true });
          invokePromise.then(
            (value) => {
              signal.removeEventListener("abort", onAbort);
              resolve(value);
            },
            (error) => {
              signal.removeEventListener("abort", onAbort);
              reject(error);
            },
          );
        })
      : await invokePromise;
  } catch (error) {
    throw classifyInvokeError(error);
  }

  return decodeProxyResponse(respBuf);
}
