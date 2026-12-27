import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionModeService,
  LOCAL_MODE_STORAGE_KEY,
  isOfflineLicensed,
} from "@editor/services/connectionModeService";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("@editor/services/selfHostedServerMonitor", () => ({
  selfHostedServerMonitor: { start: vi.fn() },
}));

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
});

describe("managed connections", () => {
  it("ignores an old guest preference when sign-in is required", async () => {
    localStorage.setItem(LOCAL_MODE_STORAGE_KEY, "true");
    invoke.mockResolvedValue({
      mode: "saas",
      server_config: null,
      lock_connection_mode: false,
      require_sign_in: true,
      cloud_only: true,
    });
    const service = new ConnectionModeService();
    expect(await service.getCurrentMode()).toBe("saas");
    await expect(service.switchToLocal()).rejects.toThrow("requires sign-in");
    expect(localStorage.getItem(LOCAL_MODE_STORAGE_KEY)).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith(
      "set_connection_mode",
      expect.anything(),
    );
  });

  it("rejects self-hosted connections before changing native or browser state", async () => {
    invoke.mockResolvedValue({
      mode: "saas",
      server_config: null,
      lock_connection_mode: false,
      cloud_only: true,
    });
    const service = new ConnectionModeService();
    await expect(
      service.switchToSelfHosted({ url: "https://example.org" }),
    ).rejects.toThrow("Stirling Cloud");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("preserves all policies after SaaS sign-in", async () => {
    invoke.mockResolvedValue({
      mode: "saas",
      server_config: null,
      lock_connection_mode: false,
      require_sign_in: true,
      cloud_only: true,
      local_processing_only: true,
    });
    const service = new ConnectionModeService();
    await service.switchToSaaS("https://cloud.example.org");
    expect(await service.getCurrentConfig()).toMatchObject({
      require_sign_in: true,
      cloud_only: true,
      local_processing_only: true,
      mode: "saas",
    });
    await expect(service.switchToLocal()).rejects.toThrow("requires sign-in");
  });

  it("allows guest use when only Cloud-only is set", async () => {
    invoke.mockResolvedValue({
      mode: "saas",
      server_config: null,
      lock_connection_mode: false,
      cloud_only: true,
    });
    const service = new ConnectionModeService();
    await service.switchToLocal();
    expect(await service.getCurrentMode()).toBe("local");
  });

  it("retains the locked self-hosted server restriction", async () => {
    invoke.mockResolvedValue({
      mode: "selfhosted",
      server_config: { url: "https://managed.example.org" },
      lock_connection_mode: true,
    });
    const service = new ConnectionModeService();
    await expect(
      service.assertSelfHostedAllowed("https://managed.example.org/"),
    ).resolves.toBeUndefined();
    await expect(
      service.assertSelfHostedAllowed("https://other.example.org"),
    ).rejects.toThrow("locked");
    await expect(
      service.switchToSaaS("https://cloud.example.org"),
    ).rejects.toThrow("locked");
    await service.switchToLocal();
    await expect(
      service.assertSelfHostedAllowed("https://managed.example.org"),
    ).resolves.toBeUndefined();
  });

  it("fails closed if the native policy cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    invoke.mockRejectedValue(new Error("Store unavailable"));
    await expect(
      new ConnectionModeService().getCurrentConfig(),
    ).rejects.toThrow("Store unavailable");
  });
});

describe("offline licence", () => {
  const signedInToCloud = {
    mode: "saas",
    server_config: { url: "https://cloud.example.org" },
    lock_connection_mode: false,
    require_sign_in: false,
    licensed: true,
  };

  it.each([
    ["a cloud connection becomes local", {}, "local", true],
    ["an invalid key changes nothing", { licensed: false }, "saas", false],
    ["required sign-in wins", { require_sign_in: true }, "saas", false],
    [
      "a self-hosted server is kept",
      { mode: "selfhosted", lock_connection_mode: true },
      "selfhosted",
      false,
    ],
  ])("%s", async (_name, overrides, mode, offline) => {
    invoke.mockResolvedValue({ ...signedInToCloud, ...overrides });
    const service = new ConnectionModeService();
    const config = await service.getCurrentConfig();
    expect(config.mode).toBe(mode);
    expect(isOfflineLicensed(config)).toBe(offline);
    expect(service.getCachedOfflineLicensed()).toBe(offline);
  });

  it("tells subscribers when a failed config read recovers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const service = new ConnectionModeService();
    const listener = vi.fn();
    service.subscribeToModeChanges(listener);
    invoke.mockRejectedValueOnce(new Error("Store unavailable"));
    const overlapping = [
      service.getCurrentConfig(),
      service.getCurrentConfig(),
    ];
    for (const read of await Promise.allSettled(overlapping))
      expect(read.status).toBe("rejected");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();

    invoke.mockResolvedValue({ ...signedInToCloud });
    await service.getCurrentConfig();
    await service.getCurrentConfig();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isOfflineLicensed(listener.mock.calls[0][0])).toBe(true);
  });
});
