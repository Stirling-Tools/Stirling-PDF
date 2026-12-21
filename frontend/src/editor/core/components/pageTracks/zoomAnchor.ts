import type { ZoomPoint } from "@editor/components/pageTracks/hooks/usePinchZoom";

/** The page under the pointer, and where on it the pointer is, as fractions. */
export interface ZoomAnchor {
  pageId: string;
  fx: number;
  fy: number;
  at: ZoomPoint;
}

/** Zoom events this close together are one pinch. */
const GESTURE_GAP_MS = 300;
/** A pointer that moves less than this during a pinch has stayed put. */
const SAME_POINT_PX = 4;

export interface ZoomGesture {
  anchor: ZoomAnchor;
  time: number;
}

/**
 * The anchor for a zoom at `at`: the gesture's own while the pinch continues
 * at the same point, so a page pushed off the pointer at a scroll limit (the
 * top of the view, the start of a lane) comes back under it once the view can
 * scroll, rather than the anchor passing to whichever page drifted there.
 */
export function zoomGestureAnchor(
  gesture: ZoomGesture | null,
  scroller: HTMLElement,
  at: ZoomPoint,
  now: number,
): ZoomAnchor | null {
  if (
    gesture &&
    now - gesture.time < GESTURE_GAP_MS &&
    Math.abs(gesture.anchor.at.clientX - at.clientX) < SAME_POINT_PX &&
    Math.abs(gesture.anchor.at.clientY - at.clientY) < SAME_POINT_PX
  ) {
    return gesture.anchor;
  }
  return captureZoomAnchor(scroller, at);
}

const tileSelector = (pageId: string) =>
  `[data-page-id="${CSS.escape(pageId)}"]`;

export function captureZoomAnchor(
  scroller: HTMLElement,
  at: ZoomPoint,
): ZoomAnchor | null {
  const tile = document
    .elementFromPoint(at.clientX, at.clientY)
    ?.closest<HTMLElement>("[data-page-id]");
  const pageId = tile?.dataset.pageId;
  if (!tile || !pageId || !scroller.contains(tile)) return null;
  const rect = tile.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    pageId,
    fx: (at.clientX - rect.left) / rect.width,
    fy: (at.clientY - rect.top) / rect.height,
    at,
  };
}

/** The nearest ancestor of `element` below `scroller` that scrolls sideways: a track's lane outside wrap mode. */
function sidewaysScroller(
  element: HTMLElement,
  scroller: HTMLElement,
): HTMLElement | null {
  for (
    let node = element.parentElement;
    node && node !== scroller;
    node = node.parentElement
  ) {
    if (node.scrollWidth > node.clientWidth) {
      const overflow = getComputedStyle(node).overflowX;
      if (overflow === "auto" || overflow === "scroll") return node;
    }
  }
  return null;
}

/**
 * Scrolls so the anchored page is back under the pointer at the same spot.
 * Needs the zoomed layout committed, virtualised rows included; a page that
 * zoomed out of the rendered window is left where it is.
 */
export function restoreZoomAnchor(scroller: HTMLElement, anchor: ZoomAnchor) {
  const tile = scroller.querySelector<HTMLElement>(tileSelector(anchor.pageId));
  if (!tile) return;
  const rect = tile.getBoundingClientRect();
  scroller.scrollTop += rect.top + anchor.fy * rect.height - anchor.at.clientY;
  const lane = sidewaysScroller(tile, scroller);
  if (lane) {
    lane.scrollLeft += rect.left + anchor.fx * rect.width - anchor.at.clientX;
  }
}
