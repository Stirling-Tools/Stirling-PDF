import { TRACK_GEOMETRY } from "@editor/components/pageTracks/constants";

/** How far pages shrink: sets the most columns a lane can show. */
const ZOOM_MIN = 0.5;

/** The room for pages, inside the lane's padding and the height of the view. */
export interface LaneSize {
  widthRem: number;
  heightRem: number;
}

/**
 * The zoom a user asked for, as pages across the lane. Null is the default:
 * pages at their natural size, as many across as fit.
 */
export type ColumnChoice = {
  columns: number;
  /**
   * With one column, where the page is between being whole in the view (0) and
   * filling the lane's width (1). More columns always fill the lane.
   */
  enlarged: number;
} | null;

export interface ColumnZoom {
  /** Scale of the page tiles, for TrackRow. */
  zoom: number;
  /** Pages across a wrapped lane; null for as many as fit. */
  columns: number | null;
  canZoomIn: boolean;
  canZoomOut: boolean;
  /** As many pages across as fit at their natural size. */
  naturalColumns: number;
  /** As many as fit at their smallest. */
  maxColumns: number;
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

/** The zoom at which a page, its number and the gap below fill the view's height. */
function wholePageZoom(heightRem: number): number {
  const { tileCanvasHeightRem, tileFooterHeightRem, gapRem, controlZoomMax } =
    TRACK_GEOMETRY;
  const below = tileFooterHeightRem + gapRem;
  const scaled = heightRem / (tileCanvasHeightRem + below);
  return Math.max(
    ZOOM_MIN,
    scaled <= controlZoomMax
      ? scaled
      : (heightRem - below * controlZoomMax) / tileCanvasHeightRem,
  );
}

/**
 * The zooms a single column runs between. They are the same in a view tall
 * enough to show the whole page at the lane's full width.
 */
function onePageRange(lane: LaneSize): { min: number; max: number } {
  const max = zoomForColumns(lane.widthRem, 1);
  return { min: Math.min(max, wholePageZoom(lane.heightRem)), max };
}

/** The choice as this lane can show it, after the window has narrowed say. */
function withinLane(lane: LaneSize, choice: ColumnChoice): ColumnChoice {
  if (!choice) return null;
  const most = columnsAtZoom(lane.widthRem, ZOOM_MIN);
  return choice.columns <= most ? choice : { columns: most, enlarged: 0 };
}

/**
 * The next choice in (`"in"`) or out (`"out"`), or the same one at the end of
 * the range. A step is one column, except that a single column has two: the
 * whole page in view, which is where a step in arrives, then the page at the
 * lane's full width.
 */
export function stepColumns(
  lane: LaneSize,
  choice: ColumnChoice,
  direction: "in" | "out",
): ColumnChoice {
  const from = withinLane(lane, choice);
  if (from?.columns === 1) {
    const { min, max } = onePageRange(lane);
    const end = direction === "in" ? 1 : 0;
    if (min < max && from.enlarged !== end) {
      return { columns: 1, enlarged: end };
    }
    if (direction === "in") return from;
  }
  const count = from?.columns ?? columnsAtZoom(lane.widthRem, 1);
  const columns = Math.max(1, count + (direction === "in" ? -1 : 1));
  const next = withinLane(lane, { columns, enlarged: 0 });
  return next?.columns === from?.columns ? from : next;
}

/**
 * The choice after scaling a single page by `factor`, between whole in the
 * view and the lane's full width. Null where that cannot move it, so the zoom
 * goes by columns instead.
 */
export function scaleOnePage(
  lane: LaneSize,
  choice: ColumnChoice,
  factor: number,
): ColumnChoice {
  if (choice?.columns !== 1) return null;
  const { min, max } = onePageRange(lane);
  if (min >= max) return null;
  const zoom = (min + choice.enlarged * (max - min)) * factor;
  const enlarged = Math.min(1, Math.max(0, (zoom - min) / (max - min)));
  return enlarged === choice.enlarged ? null : { columns: 1, enlarged };
}

/** What a choice comes to in a lane of this size. */
export function columnZoom(lane: LaneSize, choice: ColumnChoice): ColumnZoom {
  const shown = withinLane(lane, choice);
  let zoom = 1;
  if (shown?.columns === 1) {
    const { min, max } = onePageRange(lane);
    zoom = min + shown.enlarged * (max - min);
  } else if (shown) {
    zoom = zoomForColumns(lane.widthRem, shown.columns);
  }
  return {
    zoom,
    columns: shown?.columns ?? null,
    canZoomIn: stepColumns(lane, shown, "in") !== shown,
    canZoomOut: stepColumns(lane, shown, "out") !== shown,
    naturalColumns: columnsAtZoom(lane.widthRem, 1),
    maxColumns: columnsAtZoom(lane.widthRem, ZOOM_MIN),
  };
}

/**
 * How far a zoom from `from` to `to` brings its page to the middle of the view
 * (0 to 1). Gradual as a single page shrinks, so it is in view by the time it
 * is whole, without a jump at the end.
 */
export function centringFor(from: ColumnChoice, to: ColumnChoice): number {
  if (to?.columns !== 1) return 0;
  if (from?.columns !== 1) return 1 - to.enlarged;
  return to.enlarged < from.enlarged ? 1 - to.enlarged / from.enlarged : 0;
}
