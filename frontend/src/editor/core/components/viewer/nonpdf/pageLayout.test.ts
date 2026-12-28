import { describe, expect, it } from "vitest";
import {
  currentPage,
  layOutPages,
  PAGE_GAP,
  pageAt,
} from "@editor/components/viewer/nonpdf/pageLayout";

const layout = layOutPages([
  { width: 100, height: 200 },
  { width: 300, height: 50 },
  { width: 200, height: 400 },
]);

describe("page layout", () => {
  it("stacks pages with a gap and takes the widest as its width", () => {
    expect(layout.tops).toEqual([
      PAGE_GAP,
      200 + 2 * PAGE_GAP,
      250 + 3 * PAGE_GAP,
    ]);
    expect(layout.width).toBe(300);
    expect(layout.height).toBe(650 + 4 * PAGE_GAP);
  });

  it("finds the page at a position, holding to the ends outside the column", () => {
    expect(pageAt(layout, -500)).toBe(0);
    expect(pageAt(layout, layout.tops[1])).toBe(1);
    expect(pageAt(layout, layout.tops[2] - 1)).toBe(1);
    expect(pageAt(layout, 99_999)).toBe(2);
  });

  it("reaches the first and last page even when neither is mid-window", () => {
    expect(currentPage(layout, 0, 600)).toBe(0);
    expect(currentPage(layout, layout.height - 600, 600)).toBe(2);
  });
});
