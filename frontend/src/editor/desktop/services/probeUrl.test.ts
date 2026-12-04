import { afterEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { probeUrl } from "@editor/services/probeUrl";

describe("probeUrl", () => {
  afterEach(() => {
    invoke.mockReset();
  });

  it("asks Rust for the status only, with certificate checks on by default", async () => {
    invoke.mockResolvedValue(204);

    const result = await probeUrl("https://pdf.example.com", {
      method: "HEAD",
      connectTimeout: 3000,
    });

    expect(invoke).toHaveBeenCalledWith("probe_url", {
      request: {
        url: "https://pdf.example.com",
        head: true,
        connectTimeoutMs: 3000,
        acceptInvalidCerts: false,
        userAgent: null,
      },
    });
    expect(result).toEqual({ ok: true, status: 204 });
  });

  it("reports a non-2xx status as not ok", async () => {
    invoke.mockResolvedValue(503);

    await expect(
      probeUrl("https://pdf.example.com", {
        method: "GET",
        connectTimeout: 3000,
      }),
    ).resolves.toEqual({ ok: false, status: 503 });
  });
});
