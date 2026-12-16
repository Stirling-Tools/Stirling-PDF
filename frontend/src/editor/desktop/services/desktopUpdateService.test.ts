// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetTabVisibility,
  setTabHidden,
} from "@editor/tests/utils/tabVisibility";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

import { desktopUpdateService } from "@editor/services/desktopUpdateService";

describe("desktopUpdateService visibility gating", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    mocks.invoke.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    desktopUpdateService.stopPeriodicChecks();
    localStorage.clear();
    resetTabVisibility();
    vi.useRealTimers();
  });

  it("pauses the update interval while hidden and checks immediately on return", async () => {
    const onUpdateAvailable = vi.fn();
    desktopUpdateService.setCheckIntervalHours(0);
    desktopUpdateService.startPeriodicChecks(onUpdateAvailable, 0.001);

    await vi.advanceTimersByTimeAsync(3600);
    expect(mocks.invoke).toHaveBeenCalledWith("check_for_update");
    expect(mocks.invoke).toHaveBeenCalledTimes(1);

    setTabHidden(true);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    setTabHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);

    desktopUpdateService.stopPeriodicChecks();
    expect(vi.getTimerCount()).toBe(0);
  });
});
