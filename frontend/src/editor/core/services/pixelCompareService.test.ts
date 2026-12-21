// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchFontBytes: vi.fn(),
  workerConstructed: vi.fn(),
}));

vi.mock("@editor/services/fontFetch", () => ({
  fetchFontBytes: mocks.fetchFontBytes,
}));
vi.mock("@editor/workers/pixelCompareWorker?worker", () => ({
  default: class {
    constructor() {
      mocks.workerConstructed();
    }
    addEventListener() {}
    removeEventListener() {}
    postMessage() {}
    terminate() {}
  },
}));

import { runPixelCompare } from "@editor/services/pixelCompareService";

const baseArgs = () => ({
  baseFile: new File(["a"], "a.pdf", { type: "application/pdf" }),
  comparisonFile: new File(["b"], "b.pdf", { type: "application/pdf" }),
  baseFileId: "a",
  comparisonFileId: "b",
  dpi: 72,
  threshold: 0.1,
  warnings: { pageCountMismatch: "", noPages: "" },
  errors: { canvasContextUnavailable: "" },
});

const FONT = new Uint8Array([0, 1, 0, 0]);

beforeEach(() => {
  mocks.fetchFontBytes.mockReset();
  mocks.workerConstructed.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runPixelCompare font loading", () => {
  it("fails explicitly when a Liberation Sans face is unavailable", async () => {
    mocks.fetchFontBytes.mockImplementation(async (file: string) =>
      file === "LiberationSans-Bold.ttf" ? null : FONT,
    );

    await expect(runPixelCompare(baseArgs())).rejects.toThrow(
      "Unable to load font data: LiberationSans-Bold.ttf",
    );
    expect(mocks.workerConstructed).not.toHaveBeenCalled();
  });

  it("rejects promptly on cancellation while fonts are still loading", async () => {
    vi.useFakeTimers();
    mocks.fetchFontBytes.mockImplementation(() => new Promise(() => {}));
    const signal = { cancelled: false };

    const result = runPixelCompare({ ...baseArgs(), signal }).catch(
      (error: unknown) => error,
    );
    signal.cancelled = true;
    await vi.advanceTimersByTimeAsync(50);

    const error = await result;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("CANCELLED");
    expect(mocks.workerConstructed).not.toHaveBeenCalled();
  });
});
