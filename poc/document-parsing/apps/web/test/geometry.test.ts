import { describe, expect, it } from "vitest";
import { cellRects, centre, inReadingOrder, labelPosition, orderSegments, scrollOffsetFor, toRect } from "../src/lib/geometry";
import { FIXTURE } from "./fixture";

const byId = (id: string) => FIXTURE.blocks.find((b) => b.id === id)!;

describe("toRect", () => {
  it("scales 0-1 top-left boxes to pixels", () => {
    expect(toRect({ left: 0.1, top: 0.2, width: 0.5, height: 0.25 }, 1000, 800)).toEqual({ x: 100, y: 160, width: 500, height: 200 });
  });

  it("clamps boxes that spill past the page or carry junk", () => {
    expect(toRect({ left: 0.9, top: -0.1, width: 0.5, height: 2 }, 100, 100)).toEqual({ x: 90, y: 0, width: expect.closeTo(10, 6), height: 100 });
    expect(toRect({ left: Number.NaN, top: 0, width: 0.1, height: 0.1 }, 100, 100).x).toBe(0);
  });

  it("finds centres", () => {
    expect(centre({ x: 10, y: 20, width: 30, height: 40 })).toEqual({ x: 25, y: 40 });
  });
});

describe("cellRects", () => {
  it("uses a cell's own box and splits the table evenly for the rest", () => {
    const rects = cellRects(byId("b5"), 1000, 1000);
    expect(rects).toHaveLength(7);
    const own = rects.find((r) => r.cell.row === 1 && r.cell.col === 0)!;
    expect(own).toMatchObject({ x: 100, y: 200, width: 300, height: 100 });
    const qty = rects.find((r) => r.cell.row === 1 && r.cell.col === 1)!;
    expect(qty.x).toBeCloseTo(100 + 800 / 3);
    expect(qty.y).toBeCloseTo(100 + 300 / 3);
  });

  it("widens spanning cells", () => {
    const note = cellRects(byId("b5"), 1000, 1000).find((r) => r.cell.row === 2)!;
    expect(note.width).toBeCloseTo(800);
  });

  it("returns nothing for tables without a box or cells", () => {
    expect(cellRects({ ...byId("b5"), box: undefined }, 100, 100)).toEqual([]);
    expect(cellRects({ ...byId("b5"), cells: [] }, 100, 100)).toEqual([]);
  });
});

describe("reading order", () => {
  it("joins box centres and skips boxless blocks", () => {
    const page1 = FIXTURE.blocks.filter((b) => b.page === 1);
    const segs = orderSegments(inReadingOrder(page1), 100, 100);
    expect(segs).toHaveLength(3);
    expect(segs[0]).toMatchObject({ x1: 35, y1: 8 });
  });

  it("follows an explicit id sequence when given", () => {
    const ids = inReadingOrder(FIXTURE.blocks, ["b2", "b0", "zzz"]).map((b) => b.id);
    expect(ids).toEqual(["b2", "b0"]);
  });
});

describe("labels and scrolling", () => {
  it("puts chips above the box, or inside when at the page top", () => {
    expect(labelPosition({ x: 5, y: 50, width: 10, height: 10 }, 14)).toEqual({ x: 5, y: 35 });
    expect(labelPosition({ x: 5, y: 4, width: 10, height: 10 }, 14)).toEqual({ x: 5, y: 5 });
  });

  it("scrolls to the box inside the page with a margin", () => {
    expect(scrollOffsetFor(1000, 800, { left: 0, top: 0.5, width: 0.1, height: 0.1 })).toBe(1320);
    expect(scrollOffsetFor(10, 800)).toBe(0);
  });
});
