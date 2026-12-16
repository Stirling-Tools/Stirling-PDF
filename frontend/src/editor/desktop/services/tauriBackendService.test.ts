import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowConsole } from "@editor/tests/failOnConsole";

const { fetchMock, invokeMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: fetchMock }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
  isTauri: () => true,
}));
vi.mock("@editor/components/toast", () => ({ alert: vi.fn() }));

import { TauriBackendService } from "@editor/services/tauriBackendService";

describe("TauriBackendService.checkBackendHealth", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function startedService(): TauriBackendService {
    const service = new TauriBackendService();
    Object.assign(service, { backendStarted: true, backendPort: 8080 });
    return service;
  }

  it("drains a non-ok health response body", async () => {
    allowConsole.warn(/Health check failed: 503/);
    const response = new Response("starting", { status: 503 });
    fetchMock.mockResolvedValue(response);

    await expect(startedService().checkBackendHealth()).resolves.toBe(false);
    expect(response.bodyUsed).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://127.0.0.1:8080/api/v1/config/app-config",
    );
  });

  it("consumes the app-config body on success", async () => {
    const response = new Response(
      JSON.stringify({
        dependenciesReady: true,
        hardwareSigningAvailable: true,
      }),
      { status: 200 },
    );
    fetchMock.mockResolvedValue(response);
    const service = startedService();

    await expect(service.checkBackendHealth()).resolves.toBe(true);
    expect(response.bodyUsed).toBe(true);
    expect(service.isHardwareSigningAvailable()).toBe(true);
  });
});
