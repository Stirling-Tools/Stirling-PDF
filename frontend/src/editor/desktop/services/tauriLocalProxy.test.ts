import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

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

import { enforceDocumentPrivacy } from "@editor/services/documentPrivacyService";
import { create } from "@editor/services/tauriHttpClient";
import { fetchViaLocalProxy, resetFastTransportForTests, shouldUseFastLocalTransport } from "@editor/services/tauriLocalProxy";
import { allowConsole } from "@editor/tests/failOnConsole";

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

describe("tauriLocalProxy — redirects, aborts, and error classification", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    fetchMock.mockReset();
    vi.mocked(enforceDocumentPrivacy).mockReset();
    vi.mocked(enforceDocumentPrivacy).mockResolvedValue(false);
    resetFastTransportForTests();
    connectionState.mode = "selfhosted";
    connectionState.serverUrl = "http://192.168.1.10:8080";
    allowConsole.error(/\[TauriHttpClient\]/);
  });

  afterEach(() => {
    resetFastTransportForTests();
  });

  function makePdfForm(): FormData {
    const form = new FormData();
    form.append("fileInput", new File(["%PDF-1.7 payload"], "doc.pdf", { type: "application/pdf" }));
    return form;
  }

  function pdfResponse(text: string): Response {
    return new Response(text, {
      status: 200,
      headers: { "content-type": "application/pdf" },
    });
  }

  test("retries self-hosted redirects through plugin-http without disabling the fast path", async () => {
    invokeMock
      .mockResolvedValueOnce(
        encodeProxyResponse(307, new Uint8Array(), [["location", "https://192.168.1.10:8443/api/v1/misc/compress-pdf"]]),
      )
      .mockResolvedValueOnce(encodeProxyResponse(200, new TextEncoder().encode("%PDF-second")));
    fetchMock.mockResolvedValueOnce(pdfResponse("%PDF-redirected"));

    const client = create({ baseURL: "http://192.168.1.10:8080" });
    const first = await client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), { responseType: "blob" });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await first.data.text()).toBe("%PDF-redirected");

    const second = await client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), { responseType: "blob" });

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await second.data.text()).toBe("%PDF-second");
  });

  test("preserves no-redirect behaviour for local-processing-only installs", async () => {
    vi.mocked(enforceDocumentPrivacy).mockResolvedValueOnce(true);
    invokeMock.mockResolvedValueOnce(
      encodeProxyResponse(302, new Uint8Array(), [["location", "https://other.example.com/upload"]]),
    );

    const client = create({ baseURL: "http://127.0.0.1:8080" });
    await expect(
      client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), {
        responseType: "blob",
      }),
    ).rejects.toMatchObject({ response: { status: 302 } });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(shouldUseFastLocalTransport("http://127.0.0.1:8080/api/v1/misc/compress-pdf", "blob", makePdfForm())).toBe(true);
  });

  test("rejects without invoking Rust if aborted during body serialization", async () => {
    const controller = new AbortController();
    const arrayBufferSpy = vi.spyOn(Request.prototype, "arrayBuffer").mockImplementation(async () => {
      controller.abort();
      return new Uint8Array([1, 2, 3]).buffer;
    });
    invokeMock.mockResolvedValueOnce(encodeProxyResponse(200, new TextEncoder().encode("%PDF-ok")));

    try {
      await expect(
        fetchViaLocalProxy("http://192.168.1.10:8080/api/v1/misc/compress-pdf", "POST", {}, makePdfForm(), controller.signal),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(invokeMock).not.toHaveBeenCalled();
    } finally {
      arrayBufferSpy.mockRestore();
    }
  });

  test("rethrows proxied network errors without retrying plugin-http or disabling the fast path", async () => {
    invokeMock
      .mockRejectedValueOnce(
        "proxy_local_pdf_request: network: error sending request for url (http://192.168.1.10:8080/api/v1/misc/compress-pdf): connection refused",
      )
      .mockResolvedValueOnce(encodeProxyResponse(200, new TextEncoder().encode("%PDF-recovered")));

    const client = create({ baseURL: "http://192.168.1.10:8080" });
    await expect(
      client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), {
        responseType: "blob",
      }),
    ).rejects.toMatchObject({ code: "ERR_CONNECTION_REFUSED" });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();

    const recovered = await client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), { responseType: "blob" });

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await recovered.data.text()).toBe("%PDF-recovered");
  });

  test("trips the circuit breaker and falls back to plugin-http on missing IPC command", async () => {
    invokeMock.mockRejectedValueOnce("Command proxy_local_pdf_request not found");
    fetchMock.mockResolvedValueOnce(pdfResponse("%PDF-fallback-1")).mockResolvedValueOnce(pdfResponse("%PDF-fallback-2"));

    const originalWarn = console.warn;
    console.warn = vi.fn();
    try {
      const client = create({ baseURL: "http://192.168.1.10:8080" });
      const first = await client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), { responseType: "blob" });
      const second = await client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), { responseType: "blob" });

      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(await first.data.text()).toBe("%PDF-fallback-1");
      expect(await second.data.text()).toBe("%PDF-fallback-2");
    } finally {
      console.warn = originalWarn;
    }
  });

  test("trips the circuit breaker and falls back to plugin-http on a malformed response frame", async () => {
    invokeMock.mockResolvedValueOnce(new ArrayBuffer(2));
    fetchMock.mockResolvedValueOnce(pdfResponse("%PDF-fallback"));

    const originalWarn = console.warn;
    console.warn = vi.fn();
    try {
      const client = create({ baseURL: "http://192.168.1.10:8080" });
      const response = await client.post<Blob>("/api/v1/misc/compress-pdf", makePdfForm(), { responseType: "blob" });

      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await response.data.text()).toBe("%PDF-fallback");
      expect(shouldUseFastLocalTransport("http://192.168.1.10:8080/api/v1/misc/compress-pdf", "blob", makePdfForm())).toBe(
        false,
      );
    } finally {
      console.warn = originalWarn;
    }
  });
});
