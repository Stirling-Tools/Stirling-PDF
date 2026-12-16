// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startVisibleInterval } from "@editor/utils/visibilityPolling";
import {
  resetTabVisibility,
  setTabHidden,
} from "@editor/tests/utils/tabVisibility";

describe("startVisibleInterval", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    resetTabVisibility();
    vi.useRealTimers();
  });

  it("runs on the interval while visible and stops every timer while hidden", () => {
    const callback = vi.fn();
    const stop = startVisibleInterval(callback, 5000);

    vi.advanceTimersByTime(10_000);
    expect(callback).toHaveBeenCalledTimes(2);

    setTabHidden(true);
    vi.advanceTimersByTime(60_000);
    expect(callback).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);

    stop();
  });

  it("catches up immediately on return and restarts the interval", () => {
    const callback = vi.fn();
    const stop = startVisibleInterval(callback, 5000);

    setTabHidden(true);
    setTabHidden(false);
    expect(callback).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5000);
    expect(callback).toHaveBeenCalledTimes(2);

    stop();
  });

  it("does not fire while hidden at start, and stops listening after stop()", () => {
    setTabHidden(true);
    const callback = vi.fn();
    const stop = startVisibleInterval(callback, 5000);

    vi.advanceTimersByTime(60_000);
    expect(callback).not.toHaveBeenCalled();

    stop();
    setTabHidden(false);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(callback).not.toHaveBeenCalled();
  });
});
