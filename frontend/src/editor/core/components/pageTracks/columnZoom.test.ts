import { describe, expect, it } from "vitest";
import {
  centringFor,
  columnZoom,
  columnsThatFit,
  controlZoomAt,
  scaleOnePage,
  stepColumns,
  type ColumnChoice,
  type LaneSize,
} from "@editor/components/pageTracks/columnZoom";
import { TRACK_GEOMETRY } from "@editor/components/pageTracks/constants";

const { tileWidthRem, tileCanvasHeightRem, gapRem } = TRACK_GEOMETRY;

/** A lane in a view of an ordinary height, shorter than a page at full width. */
const laneOf = (widthRem: number, heightRem = 50): LaneSize => ({
  widthRem,
  heightRem,
});

/** Pages across a lane at a zoom, counted the way TrackRow lays them out. */
function columnsShown(lane: LaneSize, zoom: number): number {
  return columnsThatFit(
    lane.widthRem,
    tileWidthRem * zoom,
    gapRem * controlZoomAt(zoom),
  );
}

/** Every choice passed on the way from `choice` to the end of the range. */
function walk(
  lane: LaneSize,
  choice: ColumnChoice,
  direction: "in" | "out",
): ColumnChoice[] {
  const passed = [];
  for (;;) {
    const { canZoomIn, canZoomOut } = columnZoom(lane, choice);
    if (!(direction === "in" ? canZoomIn : canZoomOut)) return passed;
    choice = stepColumns(lane, choice, direction);
    passed.push(choice);
  }
}

const whole: ColumnChoice = { columns: 1, enlarged: 0 };
const fullWidth: ColumnChoice = { columns: 1, enlarged: 1 };

describe("stepColumns", () => {
  it.each([48.7, 80, 117.1, 236])(
    "goes a column at a time across a %srem lane, then whole page to full width",
    (width) => {
      const lane = laneOf(width);
      const natural = columnsShown(lane, 1);
      const inwards = walk(lane, null, "in");
      expect(inwards.map((choice) => choice?.columns)).toEqual([
        ...Array.from({ length: natural - 1 }, (_, i) => natural - 1 - i),
        1,
      ]);
      expect(inwards.slice(-2)).toEqual([whole, fullWidth]);

      const outwards = walk(lane, fullWidth, "out");
      expect(outwards[0]).toEqual(whole);
      expect(outwards.map((choice) => choice?.columns)).toEqual(
        outwards.map((_, i) => i + 1),
      );
      expect(outwards.length).toBeGreaterThan(natural);
    },
  );

  it("has one single-page stop where the page is whole at full width", () => {
    const tall = laneOf(40, 200);
    expect(walk(tall, { columns: 2, enlarged: 0 }, "in")).toEqual([whole]);
    expect(stepColumns(tall, whole, "out")?.columns).toBe(2);
  });

  it("zooms the only column of a narrow lane to its full width", () => {
    const lane = laneOf(18);
    expect(columnsShown(lane, 1)).toBe(1);
    const { zoom } = columnZoom(lane, stepColumns(lane, null, "in"));
    expect(zoom * tileWidthRem).toBeCloseTo(lane.widthRem, 1);
  });
});

describe("columnZoom", () => {
  it.each([2, 5, 12])("fills the lane with %s pages", (columns) => {
    const lane = laneOf(100);
    const { zoom } = columnZoom(lane, { columns, enlarged: 0 });
    const width =
      columns * tileWidthRem * zoom +
      (columns - 1) * gapRem * controlZoomAt(zoom);
    expect(width).toBeLessThanOrEqual(100);
    expect(width).toBeGreaterThan(99.8);
    expect(columnsShown(lane, zoom)).toBe(columns);
  });

  it("runs a single page from whole in the view to the lane's width", () => {
    const lane = laneOf(100);
    const height = columnZoom(lane, whole).zoom * tileCanvasHeightRem;
    expect(height).toBeLessThan(lane.heightRem);
    expect(height).toBeGreaterThan(lane.heightRem * 0.8);
    const width = columnZoom(lane, fullWidth).zoom * tileWidthRem;
    expect(width).toBeCloseTo(lane.widthRem, 1);
  });

  it("shows only as many as fit once the lane is narrower than the choice", () => {
    const narrowed = columnZoom(laneOf(40), { columns: 20, enlarged: 0 });
    expect(narrowed.columns).toBeLessThan(20);
    expect(narrowed.zoom).toBeGreaterThanOrEqual(0.5);
    expect(narrowed.canZoomOut).toBe(false);
    expect(narrowed.canZoomIn).toBe(true);
  });
});

describe("scaleOnePage", () => {
  const lane = laneOf(100);

  it("scales a single page by the factor", () => {
    const scaled = scaleOnePage(lane, whole, 1.2);
    expect(columnZoom(lane, scaled).zoom).toBeCloseTo(
      columnZoom(lane, whole).zoom * 1.2,
    );
  });

  it("stops at the whole page and at full width", () => {
    expect(scaleOnePage(lane, { columns: 1, enlarged: 0.5 }, 0.01)).toEqual(
      whole,
    );
    expect(scaleOnePage(lane, { columns: 1, enlarged: 0.5 }, 100)).toEqual(
      fullWidth,
    );
  });

  it("leaves the zoom to the columns where it cannot scale", () => {
    expect(scaleOnePage(lane, whole, 0.9)).toBeNull();
    expect(scaleOnePage(lane, fullWidth, 1.1)).toBeNull();
    expect(scaleOnePage(lane, { columns: 2, enlarged: 0 }, 1.1)).toBeNull();
    expect(scaleOnePage(lane, null, 1.1)).toBeNull();
    expect(scaleOnePage(laneOf(40, 200), whole, 1.1)).toBeNull();
  });
});

describe("centringFor", () => {
  it("centres the page fully by the time it is whole, and never as it grows", () => {
    expect(centringFor({ columns: 2, enlarged: 0 }, whole)).toBe(1);
    expect(centringFor(fullWidth, { columns: 1, enlarged: 0.75 })).toBe(0.25);
    expect(centringFor({ columns: 1, enlarged: 0.1 }, whole)).toBe(1);
    expect(centringFor(whole, fullWidth)).toBe(0);
    expect(centringFor(whole, { columns: 2, enlarged: 0 })).toBe(0);
  });
});
