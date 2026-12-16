// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetTabVisibility,
  setTabHidden,
} from "@editor/tests/utils/tabVisibility";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-http", () => ({
  fetch: mocks.fetch,
}));

import { selfHostedServerMonitor } from "@editor/services/selfHostedServerMonitor";

describe("selfHostedServerMonitor visibility gating", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.fetch.mockReset().mockResolvedValue({ ok: true, status: 200 });
  });

  afterEach(() => {
    selfHostedServerMonitor.stop();
    resetTabVisibility();
    vi.useRealTimers();
  });

  it("stops polling while hidden and checks immediately on return", async () => {
    selfHostedServerMonitor.start("http://server.example");
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);

    setTabHidden(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);

    setTabHidden(false);
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.fetch).toHaveBeenCalledTimes(5);

    selfHostedServerMonitor.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
