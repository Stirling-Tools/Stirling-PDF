import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("@editor/services/fontBaseUrl", () => ({
  getFontBaseUrl: () => "http://localhost:5173/fonts",
}));

import {
  clearFontFetchCache,
  fetchFontBytes,
} from "@editor/services/fontFetch";

beforeEach(() => {
  fetchMock.mockReset();
  clearFontFetchCache();
  vi.stubGlobal("fetch", fetchMock);
});

describe("fetchFontBytes", () => {
  it("loads a file from the font base", async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([0, 1, 0, 0, 4, 5]), { status: 200 }),
    );
    expect(await fetchFontBytes("NotoSans-Regular.ttf")).toEqual(
      new Uint8Array([0, 1, 0, 0, 4, 5]),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:5173/fonts/NotoSans-Regular.ttf",
    );
  });

  it("returns null when the response is not ok or empty", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    expect(await fetchFontBytes("Missing.ttf")).toBeNull();
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array(), { status: 200 }),
    );
    expect(await fetchFontBytes("Empty.ttf")).toBeNull();
  });

  it("rejects HTML returned by an SPA fallback", async () => {
    fetchMock.mockResolvedValue(
      new Response(new TextEncoder().encode("<!doctype html>"), {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );
    expect(await fetchFontBytes("NotoSans-Regular.ttf")).toBeNull();
  });

  it("returns null when fetch rejects", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await fetchFontBytes("NotoSans-Regular.ttf")).toBeNull();
  });

  it("reuses a downloaded face and dedupes concurrent requests", async () => {
    let release: (() => void) | undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve(
              new Response(new Uint8Array([0, 1, 0, 0, 7]), { status: 200 }),
            );
        }),
    );
    const first = fetchFontBytes("NotoSans-Regular.ttf");
    const second = fetchFontBytes("NotoSans-Regular.ttf");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    release!();
    expect(await first).toEqual(new Uint8Array([0, 1, 0, 0, 7]));
    expect(await second).toEqual(new Uint8Array([0, 1, 0, 0, 7]));
    expect(await fetchFontBytes("NotoSans-Regular.ttf")).toEqual(
      new Uint8Array([0, 1, 0, 0, 7]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
