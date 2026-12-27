import { describe, expect, it } from "vitest";
import {
  columnZoom,
  columnsThatFit,
  controlZoomAt,
  stepColumns,
  type ColumnChoice,
} from "@editor/components/pageTracks/columnZoom";
import { TRACK_GEOMETRY } from "@editor/components/pageTracks/constants";

/** Pages across a lane at a zoom, counted the way TrackRow lays them out. */
function columnsShown(laneRem: number, zoom: number): number {
  return columnsThatFit(
    laneRem,
    TRACK_GEOMETRY.tileWidthRem * zoom,
    TRACK_GEOMETRY.gapRem * controlZoomAt(zoom),
  );
}

/** Every column count passed on the way from `choice` to the end of the range. */
function walk(
  laneRem: number,
  choice: ColumnChoice,
  direction: "in" | "out",
): number[] {
  const counts = [];
  let zoom = columnZoom(laneRem, choice);
  while (direction === "in" ? zoom.canZoomIn : zoom.canZoomOut) {
    choice = stepColumns(laneRem, choice, direction);
    zoom = columnZoom(laneRem, choice);
    counts.push(columnsShown(laneRem, zoom.zoom));
  }
  return counts;
}

describe("stepColumns", () => {
  it.each([20.3, 48.7, 80, 117.1, 236])(
    "moves one column at a time across a %srem lane, down to one",
    (laneRem) => {
      const natural = columnsShown(laneRem, 1);
      const inwards = walk(laneRem, null, "in");
      expect(inwards).toEqual(
        Array.from({ length: natural - 1 }, (_, i) => natural - 1 - i),
      );
      const outwards = walk(laneRem, 1, "out");
      expect(outwards).toEqual(outwards.map((_, i) => i + 2));
      expect(outwards.at(-1)).toBeGreaterThan(natural);
    },
  );

  it("zooms the only column of a narrow lane to its full width", () => {
    const laneRem = 18;
    expect(columnsShown(laneRem, 1)).toBe(1);
    const { zoom } = columnZoom(laneRem, stepColumns(laneRem, null, "in"));
    expect(zoom * TRACK_GEOMETRY.tileWidthRem).toBeCloseTo(laneRem, 1);
  });
});

describe("columnZoom", () => {
  it.each([1, 2, 5, 12])("fills the lane with %s pages", (columns) => {
    const { zoom } = columnZoom(100, columns);
    const width =
      columns * TRACK_GEOMETRY.tileWidthRem * zoom +
      (columns - 1) * TRACK_GEOMETRY.gapRem * controlZoomAt(zoom);
    expect(width).toBeLessThanOrEqual(100);
    expect(width).toBeGreaterThan(99.8);
  });

  it("shows only as many as fit once the lane is narrower than the choice", () => {
    const narrowed = columnZoom(40, 20);
    expect(narrowed.zoom).toBeGreaterThanOrEqual(0.5);
    expect(narrowed.canZoomOut).toBe(false);
    expect(narrowed.canZoomIn).toBe(true);
  });
});
