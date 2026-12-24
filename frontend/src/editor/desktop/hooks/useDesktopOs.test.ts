// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

// platformService caches the answer for the app's lifetime, so each test
// needs a fresh copy of it.
async function load() {
  const { useDesktopOs } = await import("@editor/hooks/useDesktopOs");
  const { DesktopOs } = await import("@editor/services/platformService");
  return { useDesktopOs, DesktopOs };
}

beforeEach(() => {
  vi.resetModules();
  invoke.mockReset();
});

it("starts later callers with the OS the first lookup found", async () => {
  invoke.mockResolvedValue("macos");
  const { useDesktopOs, DesktopOs } = await load();

  const first = renderHook(() => useDesktopOs());
  expect(first.result.current).toBeNull();
  await waitFor(() => expect(first.result.current).toBe(DesktopOs.Mac));

  const later = renderHook(() => useDesktopOs());
  expect(later.result.current).toBe(DesktopOs.Mac);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("reads a failed lookup as unknown", async () => {
  invoke.mockRejectedValue(new Error("no backend"));
  const { useDesktopOs, DesktopOs } = await load();

  const { result } = renderHook(() => useDesktopOs());

  await waitFor(() => expect(result.current).toBe(DesktopOs.Unknown));
});

it("starts later callers with unknown after a failed lookup", async () => {
  invoke.mockRejectedValue(new Error("no backend"));
  const { useDesktopOs, DesktopOs } = await load();

  const first = renderHook(() => useDesktopOs());
  await waitFor(() => expect(first.result.current).toBe(DesktopOs.Unknown));

  const later = renderHook(() => useDesktopOs());
  expect(later.result.current).toBe(DesktopOs.Unknown);
  expect(invoke).toHaveBeenCalledTimes(1);
});
