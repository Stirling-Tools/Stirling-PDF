import { describe, expect, test } from "vitest";
import {
  autoCropRects,
  classifyContent,
  dropLoneInk,
  findInkBlobs,
  inkThreshold,
  pageCropRect,
  type AutoCropSettings,
  type ContentBlob,
  type PageContent,
} from "@editor/utils/autoCrop";

const PAGE = { width: 600, height: 800 };
const margins = (n: number) => ({ top: n, bottom: n, left: n, right: n });

const settings = (
  overrides: Partial<AutoCropSettings> = {},
): AutoCropSettings => ({
  margins: margins(18),
  furniture: "pin",
  minMarkSize: 3,
  sameSize: false,
  ...overrides,
});

const body = (
  x: number,
  y: number,
  width: number,
  height: number,
): ContentBlob => ({
  rect: { x, y, width, height },
  kind: "body",
});

const pageNumber: ContentBlob = {
  rect: { x: 290, y: 760, width: 20, height: 10 },
  kind: "pageNumber",
};

function page(
  pageIndex: number,
  blobs: ContentBlob[],
  hasTextLayer = true,
): PageContent {
  return { pageIndex, size: PAGE, blobs, hasTextLayer };
}

describe("pageCropRect", () => {
  test("adds the margin around the body on every side", () => {
    expect(pageCropRect(PAGE, [body(100, 100, 400, 500)], settings())).toEqual({
      x: 82,
      y: 82,
      width: 436,
      height: 536,
    });
  });

  test("stops at the page edge", () => {
    expect(pageCropRect(PAGE, [body(5, 5, 590, 790)], settings())).toEqual({
      x: 0,
      y: 0,
      width: 600,
      height: 800,
    });
  });

  test("pins a page number to the bottom edge with no margin beyond it", () => {
    const rect = pageCropRect(
      PAGE,
      [body(100, 100, 400, 500), pageNumber],
      settings(),
    );
    expect(rect).toEqual({ x: 82, y: 82, width: 436, height: 770 + 2 - 82 });
  });

  test("pins to the outermost of several footer items, in any order", () => {
    const footer: ContentBlob = {
      rect: { x: 100, y: 700, width: 400, height: 10 },
      kind: "footer",
    };
    for (const blobs of [
      [body(100, 100, 400, 500), pageNumber, footer],
      [body(100, 100, 400, 500), footer, pageNumber],
    ]) {
      expect(pageCropRect(PAGE, blobs, settings())?.height).toBe(770 + 2 - 82);
    }
  });

  test("keeps body that sits beyond a pinned header or page number", () => {
    const header: ContentBlob = {
      rect: { x: 100, y: 50, width: 400, height: 10 },
      kind: "header",
    };
    const rect = pageCropRect(
      PAGE,
      [body(100, 20, 400, 765), header, pageNumber],
      settings(),
    );
    expect(rect!.y).toBe(20 - 2);
    expect(rect!.y + rect!.height).toBe(785 + 2);
  });

  test("crops a page number out when asked to drop furniture", () => {
    const rect = pageCropRect(
      PAGE,
      [body(100, 100, 400, 500), pageNumber],
      settings({ furniture: "drop" }),
    );
    expect(rect!.y + rect!.height).toBe(618);
  });

  test("keeps the body when dropping furniture that sits inside the margin", () => {
    const close: ContentBlob = {
      rect: { x: 290, y: 605, width: 20, height: 10 },
      kind: "pageNumber",
    };
    const rect = pageCropRect(
      PAGE,
      [body(100, 100, 400, 500), close],
      settings({ furniture: "drop" }),
    );
    expect(rect!.y + rect!.height).toBe(603);
  });

  test("treats furniture as text when asked, margin included", () => {
    const rect = pageCropRect(
      PAGE,
      [body(100, 100, 400, 500), pageNumber],
      settings({ furniture: "body" }),
    );
    expect(rect!.y + rect!.height).toBe(788);
  });

  test("has nothing to crop to on a page without body content", () => {
    expect(pageCropRect(PAGE, [pageNumber], settings())).toBeNull();
  });
});

describe("classifyContent", () => {
  test("drops specks below the size threshold but never furniture", () => {
    const speck = body(50, 50, 2, 2);
    const kept = classifyContent(
      [page(0, [body(100, 100, 300, 300), speck, pageNumber])],
      3,
    );
    expect(kept.get(0)).toHaveLength(2);
    expect(kept.get(0)).not.toContain(speck);
  });

  test("drops watermarks", () => {
    const watermark: ContentBlob = {
      rect: { x: 0, y: 300, width: 600, height: 200 },
      kind: "watermark",
    };
    const kept = classifyContent(
      [page(0, [body(100, 100, 300, 300), watermark])],
      3,
    );
    expect(kept.get(0)!.map((b) => b.kind)).toEqual(["body"]);
  });

  test("finds a footer line on scans by position when most pages repeat it", () => {
    const scan = (i: number) =>
      page(i, [body(80, 80, 440, 600), body(280, 760, 40, 12)], false);
    const kept = classifyContent([scan(0), scan(1), scan(2)], 3);
    for (const blobs of kept.values()) {
      expect(blobs.map((b) => b.kind)).toEqual(["body", "footer"]);
    }
  });

  test("does not call a lone bottom line a footer on a single scanned page", () => {
    const kept = classifyContent(
      [page(0, [body(80, 80, 440, 600), body(280, 760, 40, 12)], false)],
      3,
    );
    expect(kept.get(0)!.every((b) => b.kind === "body")).toBe(true);
  });
});

describe("autoCropRects", () => {
  test("gives each page its own crop and skips blank pages", () => {
    const rects = autoCropRects(
      [
        page(0, [body(100, 100, 300, 300)]),
        page(1, []),
        page(2, [body(50, 60, 500, 600)]),
      ],
      settings(),
    );
    expect([...rects.keys()]).toEqual([0, 2]);
    expect(rects.get(0)!.width).toBe(336);
    expect(rects.get(2)!.width).toBe(536);
  });

  test("makes pages the same size, growing a page with a pinned page number upwards", () => {
    const rects = autoCropRects(
      [
        page(0, [body(100, 100, 400, 500)]),
        page(1, [body(150, 300, 300, 300), pageNumber]),
      ],
      settings({ sameSize: true }),
    );
    const [a, b] = [rects.get(0)!, rects.get(1)!];
    expect(b.width).toBe(a.width);
    expect(b.height).toBe(Math.max(a.height, b.height));
    expect(b.y + b.height).toBe(772);
  });
});

describe("findInkBlobs", () => {
  function mask(
    width: number,
    height: number,
    ink: [number, number][],
  ): Uint8Array {
    const m = new Uint8Array(width * height);
    for (const [x, y] of ink) m[y * width + x] = 1;
    return m;
  }

  test("joins ink within the radius into one box of the ink's extent", () => {
    const blobs = findInkBlobs(
      mask(20, 10, [
        [2, 2],
        [4, 2],
        [6, 3],
      ]),
      20,
      10,
      1,
    );
    expect(blobs).toEqual([{ x0: 2, y0: 2, x1: 7, y1: 4 }]);
  });

  test("keeps ink further apart than the radius separate", () => {
    const blobs = findInkBlobs(
      mask(20, 10, [
        [1, 1],
        [15, 8],
      ]),
      20,
      10,
      2,
    );
    expect(blobs).toHaveLength(2);
  });

  test("returns nothing for a blank page", () => {
    expect(findInkBlobs(new Uint8Array(100), 10, 10, 2)).toEqual([]);
  });
});

describe("classifyContent stray marks", () => {
  const text = body(100, 300, 400, 200);

  test("drops a small isolated mark beside the text on a scan", () => {
    const smudge = body(560, 380, 6, 6);
    const kept = classifyContent([page(0, [text, smudge], false)], 3);
    expect(kept.get(0)).toEqual([text]);
  });

  test("drops clustered dust, which does not anchor itself", () => {
    const specks = [body(560, 380, 4, 4), body(562, 392, 4, 4)];
    const kept = classifyContent([page(0, [text, ...specks], false)], 3);
    expect(kept.get(0)).toEqual([text]);
  });

  test("keeps a small mark close to the text", () => {
    const mark = body(504, 380, 6, 6);
    const kept = classifyContent([page(0, [text, mark], false)], 3);
    expect(kept.get(0)).toEqual([text, mark]);
  });

  test("keeps a lone mark in the bottom band, where a page number sits", () => {
    const number = body(296, 760, 6, 8);
    const kept = classifyContent([page(0, [text, number], false)], 3);
    expect(kept.get(0)).toEqual([text, number]);
  });

  test("leaves pages with a text layer alone", () => {
    const stamp = body(560, 380, 6, 6);
    const kept = classifyContent([page(0, [text, stamp])], 3);
    expect(kept.get(0)).toEqual([text, stamp]);
  });
});

describe("inkThreshold", () => {
  const histogram = (counts: Record<number, number>) => {
    const h = new Array<number>(256).fill(0);
    for (const [value, count] of Object.entries(counts)) h[+value] = count;
    return h;
  };

  test("sits a fixed contrast below clean white paper", () => {
    expect(inkThreshold(histogram({ 255: 900, 20: 100 }))).toBe(225);
  });

  test("follows grey paper, so faint ink on it still counts", () => {
    expect(inkThreshold(histogram({ 240: 900, 200: 100 }))).toBe(210);
  });

  test("moves further below grainy paper", () => {
    const grainy = histogram({ 236: 500, 246: 250, 226: 250, 40: 50 });
    expect(inkThreshold(grainy)).toBe(191);
  });

  test("ignores a lighter region on grey paper, so the ink still counts", () => {
    const boxes = histogram({ 160: 600, 255: 300, 20: 100 });
    expect(inkThreshold(boxes)).toBe(130);
  });

  test("falls back when no light shade dominates", () => {
    const photo = histogram(
      Object.fromEntries(Array.from({ length: 200 }, (_, i) => [i + 50, 1])),
    );
    expect(inkThreshold(photo)).toBe(200);
  });
});

describe("dropLoneInk", () => {
  test("clears single pixels and keeps strokes", () => {
    // prettier-ignore
    const mask = Uint8Array.from([
      1, 0, 0, 0, 0,
      0, 0, 0, 1, 0,
      0, 0, 0, 1, 0,
      0, 0, 0, 0, 0,
    ]);
    expect(Array.from(dropLoneInk(mask, 5, 4))).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0,
    ]);
  });
});
