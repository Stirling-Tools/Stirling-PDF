import { describe, expect, it } from "vitest";
import {
  cropAsSeen,
  cropFromSeen,
  seenSize,
  shareSeenCrop,
  FULL_PAGE,
  MIN_CROP_FRACTION,
  isFullPage,
  moveCropCorner,
  unrotateDelta,
  viewRectToPageCrop,
} from "@editor/components/pageTracks/pageCrop";

describe("moveCropCorner", () => {
  it("keeps a crop smaller than the minimum on the page", () => {
    // An auto crop of a lone page number: narrower than MIN_CROP_FRACTION.
    const tiny = { x: 0.01, y: 0.01, width: 0.02, height: 0.02 };
    const moved = moveCropCorner(tiny, "nw", 0.5, 0.5);
    expect(moved.x).toBeCloseTo(0.01);
    expect(moved.y).toBeCloseTo(0.01);
    expect(moved.width).toBeCloseTo(0.02);
    expect(moved.height).toBeCloseTo(0.02);
  });

  it("moves one corner and keeps the opposite one", () => {
    expect(moveCropCorner(FULL_PAGE, "nw", 0.1, 0.2)).toEqual({
      x: 0.1,
      y: 0.2,
      width: 0.9,
      height: 0.8,
    });
    const se = moveCropCorner(FULL_PAGE, "se", -0.25, -0.5);
    expect(se).toEqual({ x: 0, y: 0, width: 0.75, height: 0.5 });
  });

  it("stays on the page and no smaller than the minimum", () => {
    expect(moveCropCorner(FULL_PAGE, "ne", 0.5, -0.5)).toEqual(FULL_PAGE);
    const squashed = moveCropCorner(FULL_PAGE, "sw", 2, -2);
    expect(squashed.width).toBeCloseTo(MIN_CROP_FRACTION);
    expect(squashed.height).toBeCloseTo(MIN_CROP_FRACTION);
  });
});

describe("unrotateDelta", () => {
  it("turns a screen drag into the page's own frame", () => {
    expect(unrotateDelta(3, 5, 0)).toEqual({ dx: 3, dy: 5 });
    // Turned 90° clockwise, the page's x runs down the screen.
    expect(unrotateDelta(3, 5, 90)).toEqual({ dx: 5, dy: -3 });
    expect(unrotateDelta(3, 5, 180)).toEqual({ dx: -3, dy: -5 });
    expect(unrotateDelta(3, 5, 270)).toEqual({ dx: -5, dy: 3 });
    expect(unrotateDelta(3, 5, -90)).toEqual({ dx: -5, dy: 3 });
  });
});

describe("cropAsSeen", () => {
  // The bottom fifth cut off the unrotated page.
  const bottomCut = { x: 0, y: 0, width: 1, height: 0.8 };

  it.each([
    [0, { x: 0, y: 0, width: 1, height: 0.8 }],
    // Turned clockwise, the page's bottom is on screen at the left.
    [90, { x: 0.2, y: 0, width: 0.8, height: 1 }],
    [180, { x: 0, y: 0.2, width: 1, height: 0.8 }],
    [270, { x: 0, y: 0, width: 0.8, height: 1 }],
  ])("turns a crop %i degrees as shown", (rotation, seen) => {
    const result = cropAsSeen(bottomCut, rotation);
    expect(result.x).toBeCloseTo(seen.x);
    expect(result.y).toBeCloseTo(seen.y);
    expect(result.width).toBeCloseTo(seen.width);
    expect(result.height).toBeCloseTo(seen.height);
  });

  it.each([0, 90, 180, 270, -90, 450])(
    "cropFromSeen undoes it at %i degrees",
    (rotation) => {
      const crop = { x: 0.1, y: 0.2, width: 0.3, height: 0.5 };
      const back = cropFromSeen(cropAsSeen(crop, rotation), rotation);
      expect(back.x).toBeCloseTo(crop.x);
      expect(back.y).toBeCloseTo(crop.y);
      expect(back.width).toBeCloseTo(crop.width);
      expect(back.height).toBeCloseTo(crop.height);
    },
  );
});

describe("shareSeenCrop", () => {
  const LETTER = { width: 612, height: 792 };
  const LEGAL = { width: 612, height: 1008 };
  // 79.2pt off a Letter page's bottom and 61.2pt off its left.
  const shared = {
    crop: { x: 0.1, y: 0, width: 0.9, height: 0.9 },
    size: LETTER,
  };

  it("cuts the same distance in points off a page of another size", () => {
    const crop = shareSeenCrop(shared, LEGAL);
    expect(crop.x * LEGAL.width).toBeCloseTo(61.2);
    expect(crop.y).toBeCloseTo(0);
    expect((1 - crop.y - crop.height) * LEGAL.height).toBeCloseTo(79.2);
  });

  it("gives the page it was drawn on its own crop back", () => {
    const crop = shareSeenCrop(shared, LETTER);
    expect(crop.x).toBeCloseTo(0.1);
    expect(crop.height).toBeCloseTo(0.9);
  });

  it("shrinks cuts that would leave a smaller page too little", () => {
    const deep = {
      crop: { x: 0, y: 0.5, width: 1, height: 0.45 },
      size: LEGAL,
    };
    const crop = shareSeenCrop(deep, { width: 300, height: 400 });
    expect(crop.height).toBeCloseTo(MIN_CROP_FRACTION);
    // Both cuts shrink by the same factor, so they keep their proportion.
    expect(crop.y / (1 - crop.y - crop.height)).toBeCloseTo(0.5 / 0.05);
  });

  it("keeps the fractions when either size is unknown", () => {
    const unknown = { width: 0, height: 0 };
    expect(shareSeenCrop(shared, unknown)).toEqual(shared.crop);
    expect(shareSeenCrop({ ...shared, size: unknown }, LEGAL)).toEqual(
      shared.crop,
    );
  });
});

describe("seenSize", () => {
  it("swaps the sides of a page shown a quarter turn", () => {
    const size = { width: 612, height: 792 };
    expect(seenSize(size, 90)).toEqual({ width: 792, height: 612 });
    expect(seenSize(size, -90)).toEqual({ width: 792, height: 612 });
    expect(seenSize(size, 180)).toEqual(size);
  });
});

describe("isFullPage", () => {
  it("treats a crop at every edge as none", () => {
    expect(isFullPage(FULL_PAGE)).toBe(true);
    expect(isFullPage({ x: 0.001, y: 0, width: 0.999, height: 1 })).toBe(true);
    expect(isFullPage({ x: 0.1, y: 0, width: 0.9, height: 1 })).toBe(false);
  });
});

describe("viewRectToPageCrop", () => {
  it("measures from the top-left of an unrotated page", () => {
    const crop = viewRectToPageCrop(
      { x: 100, y: 200, width: 300, height: 400 },
      { view: [0, 0, 500, 1000], rotate: 0 },
    );
    expect(crop.x).toBeCloseTo(0.2);
    expect(crop.y).toBeCloseTo(0.2);
    expect(crop.width).toBeCloseTo(0.6);
    expect(crop.height).toBeCloseTo(0.4);
  });

  it("reads the rect in pdf.js's UserUnit-scaled space", () => {
    // pdf.js draws a /UserUnit 2 page at twice its view size.
    const crop = viewRectToPageCrop(
      { x: 200, y: 400, width: 600, height: 800 },
      { view: [0, 0, 500, 1000], rotate: 0 },
      2,
    );
    expect(crop.x).toBeCloseTo(0.2);
    expect(crop.y).toBeCloseTo(0.2);
    expect(crop.width).toBeCloseTo(0.6);
    expect(crop.height).toBeCloseTo(0.4);
  });

  it("undoes the page's own rotation", () => {
    // Shown turned 90°: the view's top-left strip is the unrotated left edge.
    const crop = viewRectToPageCrop(
      { x: 0, y: 0, width: 1000, height: 100 },
      { view: [0, 0, 500, 1000], rotate: 90 },
    );
    expect(crop.x).toBeCloseTo(0);
    expect(crop.y).toBeCloseTo(0);
    expect(crop.width).toBeCloseTo(0.2);
    expect(crop.height).toBeCloseTo(1);
  });

  it("is relative to an offset crop box", () => {
    const crop = viewRectToPageCrop(
      { x: 0, y: 0, width: 50, height: 50 },
      { view: [100, 100, 200, 200], rotate: 0 },
    );
    expect(crop).toEqual({ x: 0, y: 0, width: 0.5, height: 0.5 });
  });
});
