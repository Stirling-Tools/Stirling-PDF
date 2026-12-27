import { TRACK_GEOMETRY } from "@editor/components/pageTracks/constants";

/** How far pages shrink: sets the most columns a lane can show. */
const ZOOM_MIN = 0.5;

/**
 * The zoom a user asked for, as pages across the lane. Null is the default:
 * pages at their natural size, as many across as fit.
 */
export type ColumnChoice = number | null;

export interface ColumnZoom {
  /** Scale of the page tiles, for TrackRow. */
  zoom: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
}

/** The controls between pages stop growing at `controlZoomMax`; pages do not. */
export function controlZoomAt(zoom: number): number {
  return Math.min(zoom, TRACK_GEOMETRY.controlZoomMax);
}

/** Whole tiles that fit across a lane, never less than one. All in one unit. */
export function columnsThatFit(
  laneWidth: number,
  tileWidth: number,
  gap: number,
): number {
  return Math.max(1, Math.floor((laneWidth + gap) / (tileWidth + gap)));
}

function columnsAtZoom(laneRem: number, zoom: number): number {
  return columnsThatFit(
    laneRem,
    TRACK_GEOMETRY.tileWidthRem * zoom,
    TRACK_GEOMETRY.gapRem * controlZoomAt(zoom),
  );
}

/**
 * The zoom at which `columns` pages fill the lane. Rounded down, so the lane
 * fits that many rather than one fewer after a rounding error.
 */
function zoomForColumns(laneRem: number, columns: number): number {
  const { tileWidthRem, gapRem, controlZoomMax } = TRACK_GEOMETRY;
  const gaps = (columns - 1) * gapRem;
  const scaled = laneRem / (columns * tileWidthRem + gaps);
  const zoom =
    scaled <= controlZoomMax
      ? scaled
      : (laneRem - gaps * controlZoomMax) / (columns * tileWidthRem);
  return Math.max(ZOOM_MIN, Math.floor(zoom * 1000) / 1000);
}

/** The choice as this lane can show it, after the window has narrowed say. */
function withinLane(laneRem: number, choice: ColumnChoice): ColumnChoice {
  return choice === null
    ? null
    : Math.min(choice, columnsAtZoom(laneRem, ZOOM_MIN));
}

/**
 * The choice one column fewer (`"in"`) or more (`"out"`) than this one. The
 * same choice at the end of the range. From the default, a lane that only fits
 * one page still has a step in: to that page at the lane's full width.
 */
export function stepColumns(
  laneRem: number,
  choice: ColumnChoice,
  direction: "in" | "out",
): ColumnChoice {
  const from = withinLane(laneRem, choice) ?? columnsAtZoom(laneRem, 1);
  return withinLane(laneRem, Math.max(1, from + (direction === "in" ? -1 : 1)));
}

/** What a choice comes to in a lane `laneRem` wide inside its padding. */
export function columnZoom(laneRem: number, choice: ColumnChoice): ColumnZoom {
  const shown = withinLane(laneRem, choice);
  return {
    zoom: shown === null ? 1 : zoomForColumns(laneRem, shown),
    canZoomIn: stepColumns(laneRem, shown, "in") !== shown,
    canZoomOut: stepColumns(laneRem, shown, "out") !== shown,
  };
}
