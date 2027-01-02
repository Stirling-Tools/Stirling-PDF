// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFontFallbackConfig } from "@editor/hooks/useFontFallbackConfig";

const state = vi.hoisted(() => ({
  backendUrl: null as string | null,
  connectedBase: "",
  listeners: new Set<() => void>(),
}));

vi.mock("@editor/services/pdfiumFontFallback", () => ({
  getLocalFontFallbackConfig: () => ({
    baseUrl: state.backendUrl
      ? `${state.backendUrl}/fonts`
      : `${state.connectedBase}/fonts`,
  }),
}));
vi.mock("@editor/services/tauriBackendService", () => ({
  tauriBackendService: {
    getBackendUrl: () => state.backendUrl,
    subscribeToStatus: (listener: () => void) => {
      state.listeners.add(listener);
      return () => {
        state.listeners.delete(listener);
      };
    },
  },
}));
vi.mock("@editor/services/connectedServerBaseUrl", () => ({
  connectedServerBaseUrl: () => state.connectedBase,
}));

beforeEach(() => {
  state.backendUrl = null;
  state.connectedBase = "";
  state.listeners.clear();
});

describe("desktop useFontFallbackConfig", () => {
  it("returns null until the backend port is discovered, then resolves", () => {
    const { result } = renderHook(() => useFontFallbackConfig());
    expect(result.current).toBeNull();

    state.backendUrl = "http://127.0.0.1:54321";
    act(() => {
      state.listeners.forEach((listener) => listener());
    });

    expect(result.current?.baseUrl).toBe("http://127.0.0.1:54321/fonts");
  });

  it("resolves immediately from a connected server base", () => {
    state.connectedBase = "https://pdf.example.test";
    const { result } = renderHook(() => useFontFallbackConfig());
    expect(result.current?.baseUrl).toBe("https://pdf.example.test/fonts");
  });

  it("falls back to the current config after the resolve timeout", () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useFontFallbackConfig());
      expect(result.current).toBeNull();
      act(() => {
        vi.advanceTimersByTime(15_000);
      });
      expect(result.current).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
