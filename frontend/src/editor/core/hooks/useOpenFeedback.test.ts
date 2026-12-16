// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "@editor/constants/appVersion";

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn() }));

vi.mock("@editor/platform/openExternal", () => ({ openExternal }));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: { appVersion: "3.5.0" } }),
}));

// The URL is read at module load, so import only after stubbing it.
async function loadWithUrl(url: string) {
  vi.stubEnv("VITE_FEEDBACK_URL", url);
  return import("@editor/hooks/useOpenFeedback");
}

describe("useOpenFeedback (core)", () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    openExternal.mockClear();
  });

  it("offers no feedback without a feedback page", async () => {
    const { useOpenFeedback } = await loadWithUrl("");
    expect(renderHook(() => useOpenFeedback()).result.current).toBeNull();
  });

  it("opens the feedback page with the app and server versions", async () => {
    const { useOpenFeedback } = await loadWithUrl("https://example.com/f");
    renderHook(() => useOpenFeedback()).result.current?.();
    expect(openExternal).toHaveBeenCalledWith(
      `https://example.com/f?appVersion=${APP_VERSION}&serverVersion=3.5.0`,
    );
  });

  it("opens a feedback page given as a path on this server", async () => {
    const { useOpenFeedback } = await loadWithUrl("/support?ref=app");
    renderHook(() => useOpenFeedback()).result.current?.();
    expect(openExternal).toHaveBeenCalledWith(
      `${window.location.origin}/support?ref=app&appVersion=${APP_VERSION}&serverVersion=3.5.0`,
    );
  });
});
