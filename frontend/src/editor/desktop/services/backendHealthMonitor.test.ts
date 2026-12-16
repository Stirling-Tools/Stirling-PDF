import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { checkBackendHealth, getBackendStatus, subscribeToStatus } = vi.hoisted(
  () => ({
    checkBackendHealth: vi.fn(),
    getBackendStatus: vi.fn(() => "healthy"),
    subscribeToStatus: vi.fn(() => () => {}),
  }),
);

vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {
    checkBackendHealth,
    getBackendStatus,
    subscribeToStatus,
  },
}));

import { BackendHealthMonitor } from "@editor/services/backendHealthMonitor";

describe("BackendHealthMonitor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    checkBackendHealth.mockReset();
    getBackendStatus.mockReturnValue("healthy");
    subscribeToStatus.mockReturnValue(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls every 30s while healthy and stops with its last subscriber", async () => {
    checkBackendHealth.mockResolvedValue(true);
    const monitor = new BackendHealthMonitor();
    const unsubscribe = monitor.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(0);
    expect(checkBackendHealth).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(checkBackendHealth).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkBackendHealth).toHaveBeenCalledTimes(2);

    unsubscribe();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(checkBackendHealth).toHaveBeenCalledTimes(2);
  });

  it("keeps the 5s cadence while the backend is not healthy", async () => {
    checkBackendHealth.mockResolvedValue(false);
    const monitor = new BackendHealthMonitor();
    const unsubscribe = monitor.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().status).toBe("unhealthy");
    expect(checkBackendHealth).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(checkBackendHealth).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("does not stack a timer poll behind an in-flight check", async () => {
    let resolveCheck: (healthy: boolean) => void = () => {};
    checkBackendHealth.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveCheck = resolve;
        }),
    );
    const monitor = new BackendHealthMonitor();
    const unsubscribe = monitor.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(0);
    expect(checkBackendHealth).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(checkBackendHealth).toHaveBeenCalledTimes(1);

    resolveCheck(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().status).toBe("healthy");
    unsubscribe();
  });
});
