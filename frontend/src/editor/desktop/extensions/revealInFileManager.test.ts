// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRevealInFileManager } from "@editor/extensions/revealInFileManager";
import { DesktopOs } from "@editor/services/platformService";

const { revealItemInDir, alert, desktopOs } = vi.hoisted(() => ({
  revealItemInDir: vi.fn(),
  alert: vi.fn(),
  desktopOs: { current: null as string | null },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir }));
vi.mock("@editor/components/toast", () => ({ alert }));
vi.mock("@editor/hooks/useDesktopOs", () => ({
  useDesktopOs: () => desktopOs.current,
}));

beforeEach(() => {
  revealItemInDir.mockReset();
  alert.mockReset();
  desktopOs.current = DesktopOs.Mac;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  [DesktopOs.Mac, "revealInFileManager.finder"],
  [DesktopOs.Windows, "revealInFileManager.fileExplorer"],
  [DesktopOs.Linux, "revealInFileManager.folder"],
  [DesktopOs.Unknown, "revealInFileManager.folder"],
])("names the file manager on %s", (os, label) => {
  desktopOs.current = os;

  const { result } = renderHook(() => useRevealInFileManager());

  expect(result.current?.label).toBe(label);
});

it("offers nothing until the OS is known", () => {
  desktopOs.current = null;

  const { result } = renderHook(() => useRevealInFileManager());

  expect(result.current).toBeNull();
});

it("reveals the path in the file manager", async () => {
  revealItemInDir.mockResolvedValue(undefined);
  const { result } = renderHook(() => useRevealInFileManager());

  result.current?.reveal("/Users/ada/report.pdf");

  await vi.waitFor(() =>
    expect(revealItemInDir).toHaveBeenCalledWith("/Users/ada/report.pdf"),
  );
  expect(alert).not.toHaveBeenCalled();
});

it("tells the user when the file manager cannot show the path", async () => {
  revealItemInDir.mockRejectedValue(new Error("No such file or directory"));
  const { result } = renderHook(() => useRevealInFileManager());

  result.current?.reveal("/Users/ada/gone.pdf");

  await vi.waitFor(() =>
    expect(alert).toHaveBeenCalledWith(
      expect.objectContaining({
        alertType: "error",
        body: "/Users/ada/gone.pdf",
        privateBody: true,
      }),
    ),
  );
});
