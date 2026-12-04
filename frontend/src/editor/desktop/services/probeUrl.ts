import { invoke } from "@tauri-apps/api/core";

export interface ProbeOptions {
  method: "GET" | "HEAD";
  connectTimeout: number;
  acceptInvalidCerts?: boolean;
  userAgent?: string;
}

/**
 * The status a request to `url` gets. Rust makes the request and never hands back
 * the body, so setup can test any address the user types without the page being
 * able to read whatever answers. Rejects with the request's whole error chain.
 */
export async function probeUrl(
  url: string,
  options: ProbeOptions,
): Promise<{ ok: boolean; status: number }> {
  const status = await invoke<number>("probe_url", {
    request: {
      url,
      head: options.method === "HEAD",
      connectTimeoutMs: options.connectTimeout,
      acceptInvalidCerts: options.acceptInvalidCerts ?? false,
      userAgent: options.userAgent ?? null,
    },
  });
  return { ok: status >= 200 && status < 300, status };
}
