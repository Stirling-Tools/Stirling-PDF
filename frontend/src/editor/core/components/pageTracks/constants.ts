import type { CSSProperties } from "react";

/**
 * Lane geometry. Single source of truth: the numbers are pushed onto the track
 * element as CSS custom properties AND used by the horizontal virtualiser, so
 * the two can never drift apart.
 */
export const TRACK_GEOMETRY = {
  tileWidthRem: 8.5,
  tileCanvasHeightRem: 11.5,
  tileFooterHeightRem: 1.375,
  /** Wide enough for the gap's split and insert controls. */
  gapRem: 1.5,
  /** The lane's side padding: room for the insert control before the first
   *  page and after the last. Not zoomed, unlike the gaps. */
  lanePaddingXRem: 1.5,
  /** Extra tiles rendered either side of the visible window. */
  overscan: 6,
} as const;

/** The CSS custom properties a page tile reads for its size at a zoom. */
export const tileSizeVars = (zoom: number): CSSProperties =>
  ({
    "--pt-zoom": `${zoom}`,
    "--pt-tile-w": `${TRACK_GEOMETRY.tileWidthRem * zoom}rem`,
    "--pt-tile-h": `${TRACK_GEOMETRY.tileCanvasHeightRem * zoom}rem`,
    "--pt-tile-footer-h": `${TRACK_GEOMETRY.tileFooterHeightRem * zoom}rem`,
  }) as CSSProperties;

export const rootFontSizePx = (): number => {
  if (typeof window === "undefined") return 16;
  const parsed = parseFloat(
    getComputedStyle(document.documentElement).fontSize,
  );
  return Number.isNaN(parsed) ? 16 : parsed;
};
