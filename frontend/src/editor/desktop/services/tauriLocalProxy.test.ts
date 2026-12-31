import { beforeEach, describe, expect, test, vi } from "vitest";

const { invokeMock, fetchMock, connectionState } = vi.hoisted(() => {
  const connectionState: {
    mode: "saas" | "selfhosted" | "local" | null;
    serverUrl: string | null;
  } = { mode: "selfhosted", serverUrl: "http://192.168.1.10:8080" };
  return { invokeMock: vi.fn(), fetchMock: vi.fn(), connectionState };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: fetchMock }));
vi.mock("@editor/services/documentPrivacyService", () => ({
  enforceDocumentPrivacy: vi.fn().mockResolvedValue(false),
}));
vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: {
    getCachedMode: () => connectionState.mode,
    getCachedServerConfig: () => (connectionState.serverUrl ? { url: connectionState.serverUrl } : null),
  },
}));

import { create } from "@editor/services/tauriHttpClient";
import { shouldUseFastLocalTransport } from "@editor/services/tauriLocalProxy";

function encodeProxyResponse(
  status: number,
  body: Uint8Array,
  headers: [string, string][] = [["content-type", "application/pdf"]],
): ArrayBuffer {
  const metaBytes = new TextEncoder().encode(JSON.stringify({ status, statusText: "OK", headers }));
  const frame = new Uint8Array(4 + metaBytes.length + body.length);
  new DataView(frame.buffer).setUint32(0, metaBytes.length, false);
  frame.set(metaBytes, 4);
  frame.set(body, 4 + metaBytes.length);
  return frame.buffer;
}

function okJson() {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => "{}",
  };
}

describe("tauriLocalProxy — self-hosted binary transport", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(okJson());
    connectionState.mode = "selfhosted";
    connectionState.serverUrl = "http://192.168.1.10:8080";
  });

  test("routes FormData POST to the configured self-hosted server through proxy_local_pdf_request instead of plugin-http", async () => {
    invokeMock.mockResolvedValue(encodeProxyResponse(200, new TextEncoder().encode("%PDF-compressed")));

    const form = new FormData();
    form.append(
      "fileInput",
      new File(["%PDF-1.7 large payload"], "large.pdf", {
        type: "application/pdf",
      }),
    );
    form.append("optimizeLevel", "2");

    const client = create({ baseURL: "http://192.168.1.10:8080" });
    const response = await client.post<Blob>("/api/v1/misc/compress-pdf", form, {
      responseType: "blob",
      headers: { Authorization: "Bearer selfhosted-jwt" },
    });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("proxy_local_pdf_request", expect.any(Uint8Array));
    expect(fetchMock).not.toHaveBeenCalled();

    const sentFrame = invokeMock.mock.calls[0][1] as Uint8Array;
    const metaLen = new DataView(sentFrame.buffer, sentFrame.byteOffset, sentFrame.byteLength).getUint32(0, false);
    const meta = JSON.parse(new TextDecoder().decode(sentFrame.subarray(4, 4 + metaLen))) as {
      method: string;
      url: string;
      headers: [string, string][];
    };

    expect(meta.method).toBe("POST");
    expect(meta.url).toBe("http://192.168.1.10:8080/api/v1/misc/compress-pdf");
    const sentHeaders = new Headers(meta.headers);
    expect(sentHeaders.get("authorization")).toBe("Bearer selfhosted-jwt");
    expect(sentHeaders.get("content-type")).toMatch(/^multipart\/form-data; boundary=/);

    expect(response.data).toBeInstanceOf(Blob);
    expect(response.data.type).toBe("application/pdf");
    expect(await response.data.text()).toBe("%PDF-compressed");
  });

  test("keeps non-binary JSON requests to the self-hosted server on plugin-http", async () => {
    const client = create({ baseURL: "http://192.168.1.10:8080" });
    await client.get("/api/v1/info/status");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  test("only allows loopback or the configured self-hosted server origin and base path", () => {
    const form = new FormData();

    expect(shouldUseFastLocalTransport("http://192.168.1.10:8080/api/v1/misc/compress-pdf", "blob", form)).toBe(true);
    expect(shouldUseFastLocalTransport("http://192.168.1.99:8080/api/v1/misc/compress-pdf", "blob", form)).toBe(false);
    expect(shouldUseFastLocalTransport("http://192.168.1.10:9090/api/v1/misc/compress-pdf", "blob", form)).toBe(false);
    expect(shouldUseFastLocalTransport("https://192.168.1.10:8080/api/v1/misc/compress-pdf", "blob", form)).toBe(false);

    connectionState.serverUrl = "https://pdf.example.com/stirling/";
    expect(shouldUseFastLocalTransport("https://pdf.example.com/stirling/api/v1/misc/compress-pdf", "blob", form)).toBe(true);
    expect(shouldUseFastLocalTransport("https://pdf.example.com/stirling-other/api/v1/misc/compress-pdf", "blob", form)).toBe(
      false,
    );

    connectionState.mode = "saas";
    connectionState.serverUrl = "https://cloud.example.com";
    expect(shouldUseFastLocalTransport("https://cloud.example.com/api/v1/misc/compress-pdf", "blob", form)).toBe(false);
    expect(shouldUseFastLocalTransport("http://127.0.0.1:8080/api/v1/misc/compress-pdf", "blob", form)).toBe(true);
  });
});
