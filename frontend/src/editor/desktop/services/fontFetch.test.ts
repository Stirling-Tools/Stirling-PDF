import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
const state = vi.hoisted(() => ({ baseUrl: "https://pdf.example.test/fonts" }));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: fetchMock }));
vi.mock("@editor/services/fontBaseUrl", () => ({
  resolveFontBaseUrl: async () => state.baseUrl,
}));

import {
  clearFontFetchCache,
  fetchFontBytes,
} from "@editor/services/fontFetch";

beforeEach(() => {
  fetchMock.mockReset();
  clearFontFetchCache();
  state.baseUrl = "https://pdf.example.test/fonts";
});

describe("desktop fetchFontBytes", () => {
  it("fetches from the font base through native HTTP", async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([0, 1, 0, 0, 1, 2, 3]), { status: 200 }),
    );
    expect(await fetchFontBytes("NotoSans-Regular.ttf")).toEqual(
      new Uint8Array([0, 1, 0, 0, 1, 2, 3]),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://pdf.example.test/fonts/NotoSans-Regular.ttf",
      { method: "GET" },
    );
  });

  it("returns null when the font route fails", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    expect(await fetchFontBytes("Missing.ttf")).toBeNull();
  });

  it("returns null when native HTTP rejects", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await fetchFontBytes("NotoSans-Regular.ttf")).toBeNull();
  });

  it("reuses downloaded bytes because native HTTP has no page cache", async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([0, 1, 0, 0, 1, 2]), { status: 200 }),
    );
    await fetchFontBytes("NotoSans-Regular.ttf");
    await fetchFontBytes("NotoSans-Regular.ttf");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not cache a response that was in flight when the cache cleared", async () => {
    let release!: () => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve(
              new Response(new Uint8Array([0, 1, 0, 0, 1, 1]), {
                status: 200,
              }),
            );
        }),
    );
    const stale = fetchFontBytes("NotoSans-Regular.ttf");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    clearFontFetchCache();
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array([0, 1, 0, 0, 2, 2]), { status: 200 }),
    );
    const fresh = fetchFontBytes("NotoSans-Regular.ttf");
    release();
    await expect(stale).resolves.toEqual(new Uint8Array([0, 1, 0, 0, 1, 1]));
    await expect(fresh).resolves.toEqual(new Uint8Array([0, 1, 0, 0, 2, 2]));
    await expect(fetchFontBytes("NotoSans-Regular.ttf")).resolves.toEqual(
      new Uint8Array([0, 1, 0, 0, 2, 2]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
