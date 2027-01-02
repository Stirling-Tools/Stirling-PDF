// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserbackWidget } from "@userback/widget";

const openFeedbackPage = vi.fn();

vi.mock("@editor-core/hooks/useOpenFeedback", () => ({
  useOpenFeedback: () => openFeedbackPage,
}));

const report = { appVersion: "3.6.1", serverVersion: "3.6.0" };

vi.mock("@editor/hooks/useFeedbackReport", () => ({
  useFeedbackReport: () => report,
}));

// The token is read at module load, so import only after stubbing it.
async function loadWithToken(token: string) {
  vi.stubEnv("VITE_USERBACK_TOKEN", token);
  const { useOpenFeedback } = await import("@editor/hooks/useOpenFeedback");
  const { setUserbackInstance } =
    await import("@editor/components/feedback/userbackInstance");
  return { useOpenFeedback, setUserbackInstance };
}

describe("useOpenFeedback (saas)", () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    openFeedbackPage.mockClear();
  });

  it("offers no feedback without a Userback token", async () => {
    const { useOpenFeedback } = await loadWithToken("");
    const { result } = renderHook(() => useOpenFeedback());
    expect(result.current).toBeNull();
  });

  it("opens the feedback page until Userback has loaded", async () => {
    const { useOpenFeedback } = await loadWithToken("token");
    const { result } = renderHook(() => useOpenFeedback());
    expect(result.current).toBe(openFeedbackPage);
  });

  it("opens the Userback form, with the report attached, once it has loaded", async () => {
    const { useOpenFeedback, setUserbackInstance } =
      await loadWithToken("token");
    const open = vi.fn();
    const setData = vi.fn();
    const { result } = renderHook(() => useOpenFeedback());

    act(() => {
      setUserbackInstance({ open, setData } as unknown as UserbackWidget);
    });
    result.current?.();

    expect(setData).toHaveBeenCalledWith(report);
    expect(open).toHaveBeenCalledOnce();
    expect(setData).toHaveBeenCalledBefore(open);
    expect(openFeedbackPage).not.toHaveBeenCalled();
  });
});
