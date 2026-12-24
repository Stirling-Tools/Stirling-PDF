import { useEffect, useRef, useState } from "react";
import {
  isSourcePage,
  sourcePageKey,
  type TrackPage,
} from "@editor/components/pageTracks/types";
import type { TrackThumbnailStore } from "@editor/components/pageTracks/hooks/useTrackThumbnails";

/** Device pixels per point the thumbnail can be stretched to before it looks soft. */
const THUMBNAIL_LIMIT = 1.15;
/** An A4 page at 3 is about 1800 x 2500 pixels: sharp at one page per row on most screens, without each image costing tens of megabytes. */
const MAX_SCALE = 3;
/** How long a tile's size must hold still before it is re-rendered, so a pinch renders once at the end. */
const SETTLE_MS = 200;

/** Half steps, so small size changes reuse the same render. */
function scaleFor(devicePixelsPerPoint: number): number {
  if (devicePixelsPerPoint <= THUMBNAIL_LIMIT) return 0;
  return Math.min(MAX_SCALE, Math.ceil(devicePixelsPerPoint * 2) / 2);
}

/**
 * The height, in CSS pixels, the page fills in its tile's box at its own
 * proportions. Not the image's current height: the image is never stretched
 * past its natural size, so a scale-1 thumbnail stops growing at one CSS
 * pixel per point, and at a device pixel ratio of 1 it would never look soft.
 */
export function fittedPageHeight(
  box: { width: number; height: number },
  natural: { width: number; height: number },
): number {
  if (natural.width <= 0 || natural.height <= 0) return 0;
  return Math.min(box.height, (box.width * natural.height) / natural.width);
}

interface Shown {
  key: string;
  scale: number;
  src: string;
}

/**
 * A sharper image for a PDF page tile drawn larger than its thumbnail, or
 * null while the thumbnail is sharp enough. A sharper image already shown is
 * kept while the tile shrinks, until the thumbnail is enough again. `box` is
 * the element whose size limits the image, before the image is turned.
 */
export function useSharpTileImage(
  store: TrackThumbnailStore,
  page: TrackPage,
  image: HTMLImageElement | null,
  box: HTMLElement | null,
): string | null {
  const key = isSourcePage(page) ? sourcePageKey(page) : null;
  const heightPt = page.height;
  // The image is turned in CSS, so a quarter-turned page is limited by the
  // box's height across and its width down (see .thumbQuarterTurn).
  const quarterTurn = Math.abs(Math.round(page.rotation / 90)) % 2 === 1;
  /** Null until the tile has been measured. */
  const [wanted, setWanted] = useState<number | null>(null);
  // A tile remounted mid-scroll starts from the render it had, so it does not
  // drop back to the soft thumbnail while a new render is made.
  const [shown, setShown] = useState<Shown | null>(() => {
    const kept = key && isSourcePage(page) ? store.sharpestRender(page) : null;
    return kept && key ? { key, ...kept } : null;
  });
  const pageRef = useRef(page);
  pageRef.current = page;
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    if (!image || !box || !key || heightPt <= 0) {
      setWanted(null);
      return;
    }
    const measure = () => {
      const height =
        fittedPageHeight(
          quarterTurn
            ? { width: box.clientHeight, height: box.clientWidth }
            : { width: box.clientWidth, height: box.clientHeight },
          { width: image.naturalWidth, height: image.naturalHeight },
        ) || image.offsetHeight;
      setWanted(scaleFor((height * window.devicePixelRatio) / heightPt));
    };
    let timer: number | undefined;
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, SETTLE_MS);
    };
    const observer = new ResizeObserver(settle);
    observer.observe(box);
    image.addEventListener("load", settle);
    // At once on mount: only a resize, as in a pinch, needs to settle.
    measure();
    return () => {
      observer.disconnect();
      image.removeEventListener("load", settle);
      window.clearTimeout(timer);
    };
  }, [image, box, key, heightPt, quarterTurn]);

  useEffect(() => {
    const current = pageRef.current;
    if (wanted === null) return;
    if (wanted === 0 || !key || !isSourcePage(current)) {
      setShown(null);
      return;
    }
    const previous = shownRef.current;
    if (previous?.key === key && previous.scale >= wanted) return;
    let cancelled = false;
    void store.renderSharp(current, wanted).then((src) => {
      if (!cancelled && src) setShown({ key, scale: wanted, src });
    });
    return () => {
      cancelled = true;
    };
  }, [store, key, wanted]);

  return shown?.key === key ? shown.src : null;
}
