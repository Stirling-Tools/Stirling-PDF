// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const { serverFontsGeneration, fetchFontBytes } = vi.hoisted(() => ({
  serverFontsGeneration: vi.fn(() => 0),
  fetchFontBytes: vi.fn(),
}));

vi.mock("@editor/tools/pdfTextEditor/util/serverFonts", () => ({
  serverFontsGeneration,
}));
vi.mock("@editor/services/fontFetch", () => ({ fetchFontBytes }));

import {
  isFallbackFontReady,
  preloadFallbackFontBytes,
} from "@editor/tools/pdfTextEditor/util/fallbackFont";

const TTF = new Uint8Array([0, 1, 0, 0, 1, 2, 3, 4]);
let generation = 0;

beforeEach(() => {
  generation++;
  fetchFontBytes.mockReset();
  serverFontsGeneration.mockReset();
  serverFontsGeneration.mockReturnValue(generation);
});

describe("fallback font loading", () => {
  it("fetches the fallback face from the authenticated static route", async () => {
    fetchFontBytes.mockResolvedValue(TTF);
    const bytes = await preloadFallbackFontBytes();
    expect(bytes).toBe(TTF);
    expect(fetchFontBytes).toHaveBeenCalledWith("NotoSans-Regular.ttf");
    expect(isFallbackFontReady()).toBe(true);
  });

  it("retries after the static route fails", async () => {
    fetchFontBytes.mockResolvedValueOnce(null).mockResolvedValueOnce(TTF);
    expect(await preloadFallbackFontBytes()).toBeNull();
    expect(await preloadFallbackFontBytes()).toBe(TTF);
    expect(isFallbackFontReady()).toBe(true);
  });

  it("drops stale bytes and reloads after the server font list resets", async () => {
    fetchFontBytes.mockResolvedValue(TTF);
    await preloadFallbackFontBytes();
    expect(isFallbackFontReady()).toBe(true);

    serverFontsGeneration.mockReturnValue(generation + 1);
    expect(isFallbackFontReady()).toBe(false);
    await vi.waitFor(() => expect(isFallbackFontReady()).toBe(true));
    expect(fetchFontBytes).toHaveBeenCalledTimes(2);
  });
});
