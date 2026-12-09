import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRevealInFileManager } from "@editor/extensions/revealInFileManager";

const { revealItemInDir, alert } = vi.hoisted(() => ({
  revealItemInDir: vi.fn(),
  alert: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir }));
vi.mock("@editor/components/toast", () => ({ alert }));

function runOn(platform: string, userAgent: string) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
}

beforeEach(() => {
  revealItemInDir.mockReset();
  alert.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it.each([
  [
    "MacIntel",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    "revealInFileManager.finder",
  ],
  [
    "Win32",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    "revealInFileManager.fileExplorer",
  ],
  [
    "Linux x86_64",
    "Mozilla/5.0 (X11; Linux x86_64)",
    "revealInFileManager.folder",
  ],
])("names the file manager on %s", (platform, userAgent, label) => {
  runOn(platform, userAgent);

  const { result } = renderHook(() => useRevealInFileManager());

  expect(result.current.label).toBe(label);
});

it("reveals the path in the file manager", async () => {
  revealItemInDir.mockResolvedValue(undefined);
  const { result } = renderHook(() => useRevealInFileManager());

  result.current.reveal("/Users/ada/report.pdf");

  await vi.waitFor(() =>
    expect(revealItemInDir).toHaveBeenCalledWith("/Users/ada/report.pdf"),
  );
  expect(alert).not.toHaveBeenCalled();
});

it("tells the user when the path can no longer be found", async () => {
  revealItemInDir.mockRejectedValue(new Error("No such file or directory"));
  const { result } = renderHook(() => useRevealInFileManager());

  result.current.reveal("/Users/ada/gone.pdf");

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
