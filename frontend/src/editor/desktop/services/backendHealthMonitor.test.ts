// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetTabVisibility,
  setTabHidden,
} from "@editor/tests/utils/tabVisibility";

const mocks = vi.hoisted(() => ({
  checkBackendHealth: vi.fn(),
  subscribeToStatus: vi.fn(() => () => {}),
}));

vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {
    getBackendStatus: () => "healthy",
    subscribeToStatus: mocks.subscribeToStatus,
    checkBackendHealth: mocks.checkBackendHealth,
  },
}));

vi.mock("@editor/i18n", () => ({
  default: { t: (_key: string, fallback: string) => fallback },
}));

import { backendHealthMonitor } from "@editor/services/backendHealthMonitor";

describe("backendHealthMonitor visibility gating", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.checkBackendHealth.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    resetTabVisibility();
    vi.useRealTimers();
  });

  it("stops polling while hidden and checks immediately on return", async () => {
    const unsubscribe = backendHealthMonitor.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.checkBackendHealth).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.checkBackendHealth).toHaveBeenCalledTimes(3);

    setTabHidden(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.checkBackendHealth).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);

    setTabHidden(false);
    expect(mocks.checkBackendHealth).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.checkBackendHealth).toHaveBeenCalledTimes(5);

    unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  });
});
