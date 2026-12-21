import type { CSSProperties } from "react";
import type { AddStampParameters } from "@editor/components/tools/addStamp/useAddStampParameters";

export type ContainerSize = { width: number; height: number };
export type PageSizePts = { widthPts: number; heightPts: number } | null;
export type ImageMeta = { url: string; width: number; height: number } | null;

// Map UI margin option to backend margin factor
export const marginFactorMap: Record<
  AddStampParameters["customMargin"],
  number
> = {
  small: 0.02,
  medium: 0.035,
  large: 0.05,
  "x-large": 0.075,
};

export const A4_ASPECT_RATIO = 0.707; // width/height used elsewhere in legacy UI

// Font stack for the preview only; the server chooses a face per character from its
// bundled fallback set. Include CJK, Arabic and Thai system families so every script
// the backend draws is visible in the browser preview too.
export const STAMP_PREVIEW_FONT_FAMILY =
  "'Noto Sans', 'Noto Sans CJK JP', 'Noto Sans CJK KR', 'Noto Sans CJK SC', 'Noto Sans CJK TC', 'Noto Sans Arabic', 'Noto Sans Thai', 'Droid Sans Fallback Full', 'Yu Gothic', 'Malgun Gothic', 'Microsoft YaHei', 'Leelawadee UI', Tahoma, 'Arial Unicode MS', sans-serif";

// Preview-only tuning shared by all scripts. The backend renders at the requested
// size with the selected face's metrics; these factors compensate for browser px/pt
// scaling and keep the default Latin preview matching the previous layout.
const PREVIEW_SCALE = 1 / 1.18;
const PREVIEW_ROW_OFFSET_REM: readonly [number, number, number] = [0, 1, 2.2];
const PREVIEW_LINE_HEIGHT = 1.28;
const PREVIEW_CAP_HEIGHT_RATIO = 0.7;
const PREVIEW_WIDTH_ADJUSTMENT = 0.9;

export const stampPreviewFontSize = (fontSize: number): number =>
  Math.max(1, (fontSize * PREVIEW_SCALE) / 2);

// Lightweight parser: returns first page number from CSV/range input, otherwise 1
export const getFirstSelectedPage = (input: string): number => {
  if (!input) return 1;
  const parts = input
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (/^\d+\s*-\s*\d+$/.test(part)) {
      const low = parseInt(part.split("-")[0].trim(), 10);
      if (Number.isFinite(low) && low > 0) return low;
    }
    const n = parseInt(part, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 1;
};

export type StampPreviewStyle = {
  container: CSSProperties;
  item: CSSProperties;
};

export function computeStampPreviewStyle(
  parameters: AddStampParameters,
  imageMeta: ImageMeta,
  pageSize: PageSizePts,
  containerSize: ContainerSize,
  showQuickGrid: boolean | undefined,
  _hoverTile: number | null,
  hasPageThumbnail: boolean,
): StampPreviewStyle {
  const pageWidthPx = containerSize.width;
  const pageHeightPx = containerSize.height;
  const widthPts = pageSize?.widthPts ?? 595.28; // A4 width at 72 DPI
  const heightPts = pageSize?.heightPts ?? 841.89; // A4 height at 72 DPI
  const scaleX = pageWidthPx / widthPts;
  const scaleY = pageHeightPx / heightPts;
  if (pageWidthPx <= 0 || pageHeightPx <= 0) return { item: {}, container: {} };

  const marginPts =
    ((widthPts + heightPts) / 2) *
    (marginFactorMap[parameters.customMargin] ?? 0.035);

  // Compute content dimensions
  const heightPtsContent =
    parameters.stampType !== "text"
      ? parameters.fontSize
      : parameters.fontSize * PREVIEW_SCALE;
  let widthPtsContent = heightPtsContent;

  if (parameters.stampType === "image" && imageMeta) {
    const aspect = imageMeta.width / imageMeta.height;
    widthPtsContent = heightPtsContent * aspect;
  } else if (parameters.stampType === "text") {
    // Use Canvas 2D to measure text width for better fidelity than DOM spans
    const textLine = (parameters.stampText || "").split("\n")[0] ?? "";
    const fontPx = heightPtsContent * scaleY; // Convert point size to px using vertical scale

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.font = `${fontPx}px ${STAMP_PREVIEW_FONT_FAMILY}`;
      const metrics = ctx.measureText(textLine);
      const measuredWidthPx = metrics.width;
      // Convert measured px width back to PDF points using horizontal scale
      widthPtsContent = measuredWidthPx / scaleX;
      widthPtsContent *= PREVIEW_WIDTH_ADJUSTMENT;
    }
  }

  // Positioning helpers - mirror backend logic
  const position = parameters.position;
  const calcX = () => {
    if (parameters.overrideX >= 0 && parameters.overrideY >= 0)
      return parameters.overrideX;
    switch (position % 3) {
      case 1: // Left
        return marginPts;
      case 2: // Center
        return (widthPts - widthPtsContent) / 2;
      case 0: // Right
        return widthPts - widthPtsContent - marginPts;
      default:
        return 0;
    }
  };
  const calcY = () => {
    if (parameters.overrideX >= 0 && parameters.overrideY >= 0)
      return parameters.overrideY;
    // For text, backend positions using cap height, not full font size
    const heightForY =
      parameters.stampType === "text"
        ? heightPtsContent * PREVIEW_CAP_HEIGHT_RATIO
        : heightPtsContent;
    switch (Math.floor((position - 1) / 3)) {
      case 0: // Top
        return heightPts - heightForY - marginPts;
      case 1: // Middle
        return (heightPts - heightForY) / 2;
      case 2: // Bottom
        return marginPts;
      default:
        return 0;
    }
  };

  const xPts = calcX();
  const yPts = calcY();
  let xPx = xPts * scaleX;
  let yPx = yPts * scaleY;
  if (parameters.stampType === "text") {
    try {
      const rootFontSizePx =
        parseFloat(
          getComputedStyle(document.documentElement).fontSize || "16",
        ) || 16;
      const rowIndex = Math.floor((position - 1) / 3); // 0 top, 1 middle, 2 bottom
      const offsetRem = PREVIEW_ROW_OFFSET_REM[rowIndex] ?? 0;
      yPx += offsetRem * rootFontSizePx;
    } catch (e) {
      // no-op
      console.error(e);
    }
  }
  const widthPx = widthPtsContent * scaleX;
  const heightPx = heightPtsContent * scaleY;

  xPx = Math.max(0, Math.min(xPx, pageWidthPx - widthPx));
  yPx = Math.max(0, Math.min(yPx, pageHeightPx - heightPx));

  const opacity = Math.max(0, Math.min(1, parameters.opacity / 100));
  const displayOpacity = opacity;

  let alignItems: "flex-start" | "center" | "flex-end" = "flex-start";
  if (parameters.stampType === "text") {
    const colIndex = position % 3; // 1: left, 2: center, 0: right
    switch (colIndex) {
      case 2: // center column
        alignItems = "center";
        break;
      case 0: // right column
        alignItems = "flex-end";
        break;
      default:
        alignItems = "flex-start";
    }
  }

  return {
    container: {
      position: "relative",
      width: "100%",
      aspectRatio: `${(pageSize?.widthPts ?? 595.28) / (pageSize?.heightPts ?? 841.89)} / 1`,
      backgroundColor: hasPageThumbnail ? "white" : "rgba(255,255,255,0.03)",
      border: "1px solid var(--c-border, #333)",
      overflow: "hidden",
    },
    item: {
      position: "absolute",
      left: `${xPx}px`,
      bottom: `${yPx}px`,
      width: `${widthPx}px`,
      height: `${heightPx}px`,
      opacity: displayOpacity,
      transform: `rotate(${-parameters.rotation}deg)`,
      transformOrigin:
        parameters.stampType !== "text" ? "left bottom" : "center center",
      color: parameters.customColor,
      display: "flex",
      flexDirection: "column",
      justifyContent: "flex-start",
      lineHeight: PREVIEW_LINE_HEIGHT,
      alignItems,
      cursor: showQuickGrid ? "default" : "move",
      pointerEvents: showQuickGrid ? "none" : "auto",
    },
  };
}
