import type { ZoomPoint } from "@editor/components/pageTracks/hooks/usePinchZoom";

/** The page under the pointer, and where on it the pointer is, as fractions. */
export interface ZoomAnchor {
  pageId: string;
  fx: number;
  fy: number;
  at: ZoomPoint;
}

/** A pointer, or a page, that moves less than this between zoom steps has stayed put. */
const SAME_POINT_PX = 4;

export interface ZoomGesture {
  anchor: ZoomAnchor;
  /** Where the anchored page was left on screen; null when it was not rendered. */
  placed: PagePlacement | null;
}

interface PagePlacement {
  left: number;
  top: number;
}

/**
 * The anchor for a zoom step at `at`: the previous step's while the pointer
 * and its page have both stayed put, so a page that a reflow moved to another
 * column, or a scroll limit pushed off the pointer, comes back under it on a
 * later step rather than the anchor passing to whichever page landed there.
 * Anything else that moves the page, such as an ordinary scroll, starts afresh.
 */
export function zoomGestureAnchor(
  gesture: ZoomGesture | null,
  scroller: HTMLElement,
  at: ZoomPoint,
): ZoomAnchor | null {
  if (
    gesture &&
    Math.abs(gesture.anchor.at.clientX - at.clientX) < SAME_POINT_PX &&
    Math.abs(gesture.anchor.at.clientY - at.clientY) < SAME_POINT_PX &&
    samePlacement(gesture.placed, placementOf(scroller, gesture.anchor.pageId))
  ) {
    return gesture.anchor;
  }
  return captureZoomAnchor(scroller, at);
}

const tileSelector = (pageId: string) =>
  `[data-page-id="${CSS.escape(pageId)}"]`;

/**
 * The page itself within a tile, without the page-number footer: the footer
 * stops growing past the controls' zoom cap while the page keeps growing, so
 * a share of the whole tile would not be the same spot on the page.
 */
function pageArea(tile: HTMLElement): HTMLElement {
  return tile.querySelector<HTMLElement>("[data-page-area]") ?? tile;
}

function placementOf(
  scroller: HTMLElement,
  pageId: string,
): PagePlacement | null {
  const tile = scroller.querySelector<HTMLElement>(tileSelector(pageId));
  if (!tile) return null;
  const { left, top } = pageArea(tile).getBoundingClientRect();
  return { left, top };
}

function samePlacement(
  a: PagePlacement | null,
  b: PagePlacement | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.left - b.left) < SAME_POINT_PX &&
    Math.abs(a.top - b.top) < SAME_POINT_PX
  );
}

/** How far a point is from a box, squared; 0 inside it. */
function distanceTo(rect: DOMRect, { clientX, clientY }: ZoomPoint): number {
  const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
  const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
  return dx * dx + dy * dy;
}

/**
 * The page at `at`, or the nearest one where that is a gap or the space beside
 * a page narrower than its lane.
 */
function tileNear(scroller: HTMLElement, at: ZoomPoint): HTMLElement | null {
  const hit = document
    .elementFromPoint(at.clientX, at.clientY)
    ?.closest<HTMLElement>("[data-page-id]");
  if (hit && scroller.contains(hit)) return hit;
  let nearest: HTMLElement | null = null;
  let least = Infinity;
  for (const tile of scroller.querySelectorAll<HTMLElement>("[data-page-id]")) {
    const distance = distanceTo(tile.getBoundingClientRect(), at);
    if (distance < least) {
      nearest = tile;
      least = distance;
    }
  }
  return nearest;
}

export function captureZoomAnchor(
  scroller: HTMLElement,
  at: ZoomPoint,
): ZoomAnchor | null {
  const tile = tileNear(scroller, at);
  const pageId = tile?.dataset.pageId;
  if (!tile || !pageId) return null;
  const rect = pageArea(tile).getBoundingClientRect();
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
 * Scrolls so the anchored page is back under the pointer at the same spot,
 * and returns the gesture for the next step to carry on from. Needs the zoomed
 * layout committed, virtualised rows included; a page that zoomed out of the
 * rendered window is left where it is.
 *
 * `centring` moves the page that share of the way (0 to 1) from there to the
 * middle of the view, and anchors the spot that brings under the pointer.
 *
 * Restores across only where the page's lane scrolls sideways. In wrap mode
 * nothing does, by design, so a reflow to fewer columns can move the page to
 * another column; only its row is kept under the pointer.
 */
export function restoreZoomAnchor(
  scroller: HTMLElement,
  anchor: ZoomAnchor,
  centring = 0,
): ZoomGesture {
  const tile = scroller.querySelector<HTMLElement>(tileSelector(anchor.pageId));
  if (!tile) return { anchor, placed: null };
  const area = pageArea(tile);
  const rect = area.getBoundingClientRect();
  const shift = rect.top + anchor.fy * rect.height - anchor.at.clientY;
  const view = scroller.getBoundingClientRect();
  const toMiddle =
    rect.top + rect.height / 2 - (view.top + scroller.clientHeight / 2);
  scroller.scrollTop += shift + (toMiddle - shift) * centring;
  const lane = sidewaysScroller(tile, scroller);
  if (lane) {
    lane.scrollLeft += rect.left + anchor.fx * rect.width - anchor.at.clientX;
  }
  const placed = placementOf(scroller, anchor.pageId);
  if (!centring || !placed) return { anchor, placed };
  const fy = (anchor.at.clientY - placed.top) / rect.height;
  return { anchor: { ...anchor, fy }, placed };
}
