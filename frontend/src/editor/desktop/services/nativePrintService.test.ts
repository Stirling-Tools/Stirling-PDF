import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectConsole } from "@editor/tests/failOnConsole";

const invoke = vi.hoisted(() => vi.fn());
const tempDir = vi.hoisted(() => vi.fn());
const join = vi.hoisted(() => vi.fn());
const readDir = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
const writeFile = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/path", () => ({ tempDir, join }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readDir, remove, writeFile }));

import { cleanupNativePrintFiles } from "@editor/services/nativePrintService";

beforeEach(() => {
  tempDir.mockReset().mockResolvedValue("/tmp");
  join
    .mockReset()
    .mockImplementation(async (...parts: string[]) => parts.join("/"));
  readDir.mockReset().mockResolvedValue([]);
  remove.mockReset().mockResolvedValue(undefined);
  writeFile.mockReset().mockResolvedValue(undefined);
  invoke.mockReset().mockResolvedValue(undefined);
});

describe("cleanupNativePrintFiles", () => {
  it("removes only stale Stirling print files", async () => {
    readDir.mockResolvedValue([
      { name: "stirling-print-old.pdf", isFile: true },
      { name: "other.pdf", isFile: true },
    ]);

    await cleanupNativePrintFiles();

    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("/tmp/stirling-print-old.pdf");
  });

  it("ignores scan failures", async () => {
    expectConsole.warn(/Failed to scan stale print files/);
    readDir.mockRejectedValue(new Error("denied"));

    await expect(cleanupNativePrintFiles()).resolves.toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });
});
