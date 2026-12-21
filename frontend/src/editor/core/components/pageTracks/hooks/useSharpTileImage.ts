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

interface Shown {
  key: string;
  scale: number;
  src: string;
}

/**
 * A sharper image for a PDF page tile drawn larger than its thumbnail, or
 * null while the thumbnail is sharp enough. A sharper image already shown is
 * kept while the tile shrinks, until the thumbnail is enough again.
 */
export function useSharpTileImage(
  store: TrackThumbnailStore,
  page: TrackPage,
  image: HTMLImageElement | null,
): string | null {
  const key = isSourcePage(page) ? sourcePageKey(page) : null;
  const heightPt = page.height;
  const [wanted, setWanted] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    if (!image || !key || heightPt <= 0) {
      setWanted(0);
      return;
    }
    let timer: number | undefined;
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setWanted(
          scaleFor((image.offsetHeight * window.devicePixelRatio) / heightPt),
        );
      }, SETTLE_MS);
    };
    const observer = new ResizeObserver(settle);
    observer.observe(image);
    settle();
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [image, key, heightPt]);

  useEffect(() => {
    const current = pageRef.current;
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
