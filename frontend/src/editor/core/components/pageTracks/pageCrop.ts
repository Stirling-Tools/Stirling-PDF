import type { PageCrop, PageSize } from "@editor/components/pageTracks/types";
import {
  viewRectToPdfBox,
  type PageGeometry,
  type ViewRect,
} from "@editor/utils/pageCrops";

export type CropCorner = "nw" | "ne" | "se" | "sw";

export const FULL_PAGE: PageCrop = { x: 0, y: 0, width: 1, height: 1 };

/** Smallest share of the page a crop can keep along either side. */
export const MIN_CROP_FRACTION = 0.05;
/** A crop this close to every edge is no crop. */
const FULL_PAGE_TOLERANCE = 0.002;

export function isFullPage(crop: PageCrop): boolean {
  return (
    crop.x <= FULL_PAGE_TOLERANCE &&
    crop.y <= FULL_PAGE_TOLERANCE &&
    crop.x + crop.width >= 1 - FULL_PAGE_TOLERANCE &&
    crop.y + crop.height >= 1 - FULL_PAGE_TOLERANCE
  );
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * `crop` with one corner moved by (dx, dy), fractions of the unrotated page.
 * The opposite corner stays put; the crop stays on the page and no smaller
 * than MIN_CROP_FRACTION, or than its own size on a side where auto crop
 * already made it smaller.
 */
export function moveCropCorner(
  crop: PageCrop,
  corner: CropCorner,
  dx: number,
  dy: number,
): PageCrop {
  let left = crop.x;
  let top = crop.y;
  let right = crop.x + crop.width;
  let bottom = crop.y + crop.height;
  const minWidth = Math.min(MIN_CROP_FRACTION, crop.width);
  const minHeight = Math.min(MIN_CROP_FRACTION, crop.height);
  if (corner === "nw" || corner === "sw") {
    left = clamp(left + dx, 0, right - minWidth);
  } else {
    right = clamp(right + dx, left + minWidth, 1);
  }
  if (corner === "nw" || corner === "ne") {
    top = clamp(top + dy, 0, bottom - minHeight);
  } else {
    bottom = clamp(bottom + dy, top + minHeight, 1);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Clockwise quarter turns, 0 to 3, of a rotation in degrees. */
function quarterTurns(rotation: number): number {
  return ((((Math.round(rotation / 90) * 90) % 360) + 360) % 360) / 90;
}

/**
 * A page's crop as it looks on screen, with the page shown turned `rotation`
 * degrees clockwise: fractions of the turned page, from its on-screen top-left.
 */
export function cropAsSeen(crop: PageCrop, rotation: number): PageCrop {
  const { x, y, width, height } = crop;
  switch (quarterTurns(rotation)) {
    case 1:
      return { x: 1 - y - height, y: x, width: height, height: width };
    case 2:
      return { x: 1 - x - width, y: 1 - y - height, width, height };
    case 3:
      return { x: y, y: 1 - x - width, width: height, height: width };
    default:
      return crop;
  }
}

/** The inverse of {@link cropAsSeen}: an on-screen crop in the frame of a page shown turned `rotation`. */
export function cropFromSeen(seen: PageCrop, rotation: number): PageCrop {
  return cropAsSeen(seen, 360 - quarterTurns(rotation) * 90);
}

/**
 * A crop drawn on one page as it looks on screen ({@link cropAsSeen}), with
 * that page's on-screen size in points: the form a crop is shared in across a
 * selection.
 */
export interface SeenCrop {
  crop: PageCrop;
  size: PageSize;
}

/** A page's size as shown, turned `rotation` degrees clockwise. */
export function seenSize(size: PageSize, rotation: number): PageSize {
  return quarterTurns(rotation) % 2
    ? { width: size.height, height: size.width }
    : { width: size.width, height: size.height };
}

/**
 * Cuts the same distance off each end of an axis `to` points long as
 * `start`/`length` cut off one `from` points long. Both cuts shrink together
 * when they would leave less than MIN_CROP_FRACTION; an unknown length (0)
 * keeps the fractions.
 */
function shareAxis(
  start: number,
  length: number,
  from: number,
  to: number,
): [number, number] {
  if (from <= 0 || to <= 0) return [start, length];
  const before = start * from;
  const after = (1 - start - length) * from;
  const room = to * (1 - MIN_CROP_FRACTION);
  const scale = before + after > room ? room / (before + after) : 1;
  const cutBefore = (before * scale) / to;
  const cutAfter = (after * scale) / to;
  return [cutBefore, 1 - cutBefore - cutAfter];
}

/**
 * `shared` as an on-screen crop of a page shown `size` points: each on-screen
 * edge moves in by the same distance in points as on the page it was drawn on,
 * so pages of other sizes lose the same margin rather than the same share.
 */
export function shareSeenCrop(shared: SeenCrop, size: PageSize): PageCrop {
  const { crop } = shared;
  const [x, width] = shareAxis(
    crop.x,
    crop.width,
    shared.size.width,
    size.width,
  );
  const [y, height] = shareAxis(
    crop.y,
    crop.height,
    shared.size.height,
    size.height,
  );
  return { x, y, width, height };
}

/**
 * A screen-space drag turned into the page's own unrotated frame: a page
 * shown turned 90° clockwise moves its own x when the pointer moves down.
 */
export function unrotateDelta(
  dx: number,
  dy: number,
  rotation: number,
): { dx: number; dy: number } {
  switch (quarterTurns(rotation)) {
    case 1:
      return { dx: dy, dy: -dx };
    case 2:
      return { dx: -dx, dy: -dy };
    case 3:
      return { dx: -dy, dy: dx };
    default:
      return { dx, dy };
  }
}

/**
 * An auto crop result, in pdf.js view space (rotation applied), as a
 * PageCrop of the unrotated page that `geometry.view` describes. pdf.js
 * scales its viewports by the page's `userUnit` (PDF 1.6 /UserUnit), so the
 * rect is divided by it to get back to the view's own units.
 */
export function viewRectToPageCrop(
  rect: ViewRect,
  geometry: PageGeometry,
  userUnit = 1,
): PageCrop {
  const [x0, y0, x1, y1] = geometry.view;
  const width = x1 - x0;
  const height = y1 - y0;
  const box = viewRectToPdfBox(
    {
      x: rect.x / userUnit,
      y: rect.y / userUnit,
      width: rect.width / userUnit,
      height: rect.height / userUnit,
    },
    geometry,
  );
  const x = clamp((box.x - x0) / width, 0, 1);
  const y = clamp((y1 - (box.y + box.height)) / height, 0, 1);
  return {
    x,
    y,
    width: clamp(box.width / width, 0, 1 - x),
    height: clamp(box.height / height, 0, 1 - y),
  };
}
