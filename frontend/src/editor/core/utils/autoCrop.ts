/**
 * Auto crop: from what each page draws, a crop that keeps the body text plus
 * a margin, with running headers and page numbers handled separately so they
 * can stay at the crop's edge. Pure functions over view-space rectangles (see
 * utils/pageCrops); reading the PDF happens in services/cropPageAnalysis.
 */
import type { ViewRect } from "@editor/utils/pageCrops";

export type ContentKind =
  | "body"
  | "header"
  | "footer"
  | "pageNumber"
  | "watermark";

/** One patch of ink on a page: a word group, line, paragraph or picture. */
export interface ContentBlob {
  rect: ViewRect;
  kind: ContentKind;
}

export interface PageContent {
  pageIndex: number;
  size: { width: number; height: number };
  blobs: ContentBlob[];
  /** Whether furniture came from the text layer; pages without one are matched by position. */
  hasTextLayer: boolean;
}

/** How running headers, footers and page numbers shape the crop. */
export type FurnitureMode = "pin" | "drop" | "body";

export interface Margins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface AutoCropSettings {
  margins: Margins;
  furniture: FurnitureMode;
  /** Ink patches smaller than this, in points on both sides, are scanner dust. */
  minMarkSize: number;
  /** Every page takes the largest crop instead of fitting its own content. */
  sameSize: boolean;
}

/** Share of the page height from each edge where headers and footers sit. */
const EDGE_BAND = 0.12;
/** Space, in points, kept between a pinned header or page number and the crop edge. */
const PIN_PAD = 2;
/** Least gap, in points, between a header or footer line and the body on a page with no text layer. */
const FURNITURE_GAP = 8;
/** Tallest a header or footer line can be, as a share of the page height. */
const FURNITURE_MAX_HEIGHT = 0.05;
/** On a scan, a mark no bigger than this in points on either side, standing alone, is dirt. */
const STRAY_MARK_SIZE = 10;
/** Least gap, in points, between a stray mark and the content around it. */
const STRAY_MARK_GAP = 12;

const right = (r: ViewRect) => r.x + r.width;
const bottom = (r: ViewRect) => r.y + r.height;

export function unionRect(a: ViewRect, b: ViewRect): ViewRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(right(a), right(b)) - x,
    height: Math.max(bottom(a), bottom(b)) - y,
  };
}

function unionAll(rects: readonly ViewRect[]): ViewRect | null {
  return rects.reduce<ViewRect | null>(
    (acc, r) => (acc ? unionRect(acc, r) : r),
    null,
  );
}

function isFurniture(kind: ContentKind): boolean {
  return kind === "header" || kind === "footer" || kind === "pageNumber";
}

/** Blobs grouped into rows whose vertical extents overlap, top to bottom. */
function rows(blobs: readonly ContentBlob[]): ContentBlob[][] {
  const sorted = [...blobs].sort((a, b) => a.rect.y - b.rect.y);
  const result: { bottom: number; blobs: ContentBlob[] }[] = [];
  for (const blob of sorted) {
    const last = result[result.length - 1];
    if (last && blob.rect.y <= last.bottom) {
      last.blobs.push(blob);
      last.bottom = Math.max(last.bottom, bottom(blob.rect));
    } else {
      result.push({ bottom: bottom(blob.rect), blobs: [blob] });
    }
  }
  return result.map((row) => row.blobs);
}

function rowRect(row: readonly ContentBlob[]): ViewRect {
  return unionAll(row.map((b) => b.rect))!;
}

/** The first or last row of a page with no text layer, if it sits apart like a header or footer line. */
function edgeRow(
  page: PageContent,
  body: readonly ContentBlob[],
  edge: "top" | "bottom",
): ContentBlob[] | null {
  const all = rows(body);
  if (all.length < 2) return null;
  const { height } = page.size;
  const [row, neighbour] =
    edge === "top"
      ? [all[0], all[1]]
      : [all[all.length - 1], all[all.length - 2]];
  const rect = rowRect(row);
  const next = rowRect(neighbour);
  const inBand =
    edge === "top"
      ? bottom(rect) <= height * EDGE_BAND
      : rect.y >= height * (1 - EDGE_BAND);
  const gap = edge === "top" ? next.y - bottom(rect) : rect.y - bottom(next);
  return inBand &&
    gap >= FURNITURE_GAP &&
    rect.height <= height * FURNITURE_MAX_HEIGHT
    ? row
    : null;
}

/**
 * The blobs that count on each page once dust is dropped, with headers and
 * footers on pages without a text layer found by position: a line apart at
 * the top or bottom on at least half of those pages, and at least two.
 */
export function classifyContent(
  pages: readonly PageContent[],
  minMarkSize: number,
): Map<number, ContentBlob[]> {
  const kept = new Map<number, ContentBlob[]>();
  for (const page of pages) {
    kept.set(
      page.pageIndex,
      page.blobs.filter(
        (blob) =>
          blob.kind !== "watermark" &&
          (isFurniture(blob.kind) ||
            Math.max(blob.rect.width, blob.rect.height) >= minMarkSize),
      ),
    );
  }

  const inkOnly = pages.filter((page) => !page.hasTextLayer);
  for (const page of inkOnly) {
    const blobs = kept.get(page.pageIndex)!;
    kept.set(
      page.pageIndex,
      blobs.filter((blob) => !isStrayMark(blob, blobs, page.size.height)),
    );
  }
  const needed = Math.max(2, Math.ceil(inkOnly.length / 2));
  for (const edge of ["top", "bottom"] as const) {
    const found = new Map<number, ContentBlob[]>();
    for (const page of inkOnly) {
      const row = edgeRow(page, kept.get(page.pageIndex)!, edge);
      if (row) found.set(page.pageIndex, row);
    }
    if (found.size < needed) continue;
    for (const [pageIndex, row] of found) {
      const marked = new Set(row);
      kept.set(
        pageIndex,
        kept
          .get(pageIndex)!
          .map((blob) =>
            marked.has(blob)
              ? { ...blob, kind: edge === "top" ? "header" : "footer" }
              : blob,
          ),
      );
    }
  }
  return kept;
}

function isSmallMark(blob: ContentBlob): boolean {
  return (
    blob.kind === "body" &&
    blob.rect.width <= STRAY_MARK_SIZE &&
    blob.rect.height <= STRAY_MARK_SIZE
  );
}

/**
 * A small body mark clear of all larger content, between the top and bottom
 * bands: a smudge or speck on a scan. Other small marks don't anchor it, as
 * dust comes in clusters. The bands are left alone, since a page number there
 * may be just as small and alone when no other page repeats it.
 */
function isStrayMark(
  blob: ContentBlob,
  blobs: readonly ContentBlob[],
  pageHeight: number,
): boolean {
  if (!isSmallMark(blob)) return false;
  const { rect } = blob;
  const middle = rect.y + rect.height / 2;
  if (
    middle < pageHeight * EDGE_BAND ||
    middle > pageHeight * (1 - EDGE_BAND)
  ) {
    return false;
  }
  return blobs.every(
    (other) =>
      isSmallMark(other) || gapBetween(rect, other.rect) > STRAY_MARK_GAP,
  );
}

function gapBetween(a: ViewRect, b: ViewRect): number {
  const dx = Math.max(0, b.x - right(a), a.x - right(b));
  const dy = Math.max(0, b.y - bottom(a), a.y - bottom(b));
  return Math.hypot(dx, dy);
}

function clampToPage(
  r: { left: number; top: number; right: number; bottom: number },
  size: { width: number; height: number },
): ViewRect {
  const left = Math.max(0, r.left);
  const top = Math.max(0, r.top);
  return {
    x: left,
    y: top,
    width: Math.min(size.width, r.right) - left,
    height: Math.min(size.height, r.bottom) - top,
  };
}

/**
 * The crop for one page from its kept blobs, or null when it has no body
 * content. Pinned furniture sets the crop edge on its side with no margin, so
 * a page number stays at the bottom edge or corner; the margin is for the words.
 */
export function pageCropRect(
  size: { width: number; height: number },
  blobs: readonly ContentBlob[],
  settings: Pick<AutoCropSettings, "margins" | "furniture">,
): ViewRect | null {
  const furniture = blobs.filter((b) => isFurniture(b.kind)).map((b) => b.rect);
  const bodyRects = blobs.filter((b) => b.kind === "body").map((b) => b.rect);
  if (settings.furniture === "body") bodyRects.push(...furniture);
  const content = unionAll(bodyRects);
  if (!content) return null;

  const { margins } = settings;
  const edges = {
    left: content.x - margins.left,
    top: content.y - margins.top,
    right: right(content) + margins.right,
    bottom: bottom(content) + margins.bottom,
  };
  const middle = content.y + content.height / 2;

  if (settings.furniture === "pin") {
    const below = furniture.filter((f) => f.y > middle);
    const above = furniture.filter((f) => f.y <= middle);
    // The body counts too: a line beyond the pinned item must not be cut off.
    if (below.length) {
      edges.bottom =
        Math.max(bottom(content), ...below.map((f) => bottom(f))) + PIN_PAD;
    }
    if (above.length) {
      edges.top = Math.min(content.y, ...above.map((f) => f.y)) - PIN_PAD;
    }
    for (const f of furniture) {
      edges.left = Math.min(edges.left, f.x - PIN_PAD);
      edges.right = Math.max(edges.right, right(f) + PIN_PAD);
    }
  } else if (settings.furniture === "drop") {
    for (const f of furniture) {
      if (f.y > middle) {
        edges.bottom = Math.max(
          bottom(content),
          Math.min(edges.bottom, f.y - PIN_PAD),
        );
      } else {
        edges.top = Math.min(
          content.y,
          Math.max(edges.top, bottom(f) + PIN_PAD),
        );
      }
    }
  }
  return clampToPage(edges, size);
}

/**
 * Crops for every page with content, keyed by page index. With `sameSize`,
 * each page takes the largest width and height; the extra space goes evenly
 * either side, except that a page whose only pinned furniture is at the
 * bottom grows upwards so its page number stays on the edge.
 */
export function autoCropRects(
  pages: readonly PageContent[],
  settings: AutoCropSettings,
): Map<number, ViewRect> {
  const kept = classifyContent(pages, settings.minMarkSize);
  const crops = new Map<number, ViewRect>();
  for (const page of pages) {
    const rect = pageCropRect(page.size, kept.get(page.pageIndex)!, settings);
    if (rect) crops.set(page.pageIndex, rect);
  }
  if (!settings.sameSize || crops.size === 0) return crops;

  const width = Math.max(...[...crops.values()].map((r) => r.width));
  const height = Math.max(...[...crops.values()].map((r) => r.height));
  for (const page of pages) {
    const rect = crops.get(page.pageIndex);
    if (!rect) continue;
    const blobs = kept.get(page.pageIndex)!;
    const pinnedBottomOnly =
      settings.furniture === "pin" &&
      blobs.some(
        (b) => isFurniture(b.kind) && b.rect.y > page.size.height / 2,
      ) &&
      !blobs.some(
        (b) => isFurniture(b.kind) && b.rect.y <= page.size.height / 2,
      );
    const extraW = width - rect.width;
    const extraH = height - rect.height;
    const w = Math.min(width, page.size.width);
    const h = Math.min(height, page.size.height);
    const x = rect.x - extraW / 2;
    const y = pinnedBottomOnly ? rect.y - extraH : rect.y - extraH / 2;
    crops.set(page.pageIndex, {
      x: Math.min(Math.max(0, x), page.size.width - w),
      y: Math.min(Math.max(0, y), page.size.height - h),
      width: w,
      height: h,
    });
  }
  return crops;
}

/** Least drop below the paper's luminance that counts as ink, so a clean page still ignores faint tints. */
const MIN_INK_CONTRAST = 30;
/** How many deviations of paper noise below the paper ink must reach, so grain on a scan is not ink. */
const NOISE_DEVIATIONS = 4.5;
/**
 * Furthest above the paper's shade that still reads as its grain. Lighter
 * shades are a region of their own, such as white boxes on grey paper.
 */
const NOISE_WINDOW = 24;
/** Ink cutoff when the page has no clear paper colour, such as a full-page photo. */
const DEFAULT_INK_LUMINANCE = 200;

/**
 * The luminance (0-255) below which a pixel is ink, from the page's own
 * paper: the most common light shade, less its noise. Measured per page so a
 * faint scan on grey paper still has ink and a grainy one is not all ink.
 * Noise is read from shades just lighter than the paper, which ink cannot reach.
 */
export function inkThreshold(histogram: ArrayLike<number>): number {
  let paper = -1;
  for (let v = 128; v < 256; v++) {
    if (paper < 0 || histogram[v] > histogram[paper]) paper = v;
  }
  let total = 0;
  for (let v = 0; v < 256; v++) total += histogram[v];
  if (paper < 0 || total === 0 || histogram[paper] < total * 0.02) {
    return DEFAULT_INK_LUMINANCE;
  }
  let spread = 0;
  let count = 0;
  for (let v = paper + 1; v <= Math.min(255, paper + NOISE_WINDOW); v++) {
    spread += histogram[v] * (v - paper) ** 2;
    count += histogram[v];
  }
  const deviation = count ? Math.sqrt(spread / count) : 0;
  return paper - Math.max(MIN_INK_CONTRAST, NOISE_DEVIATIONS * deviation);
}

/** Clears ink pixels with no ink among their eight neighbours: single-pixel grain. */
export function dropLoneInk(
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const result = mask.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      let alone = true;
      for (let dy = -1; dy <= 1 && alone; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if ((dx || dy) && nx >= 0 && nx < width && mask[ny * width + nx]) {
            alone = false;
            break;
          }
        }
      }
      if (alone) result[i] = 0;
    }
  }
  return result;
}

export interface InkBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Patches of ink in a binary mask (1 = ink), as pixel boxes [x0, x1) × [y0, y1).
 * Ink within `radius` pixels of other ink joins one patch, so a line or
 * paragraph comes back as one box rather than one per glyph; each box covers
 * only the ink itself.
 */
export function findInkBlobs(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): InkBox[] {
  const dilated = dilate(mask, width, height, radius);
  const labels = new Int32Array(width * height).fill(-1);
  const stack: number[] = [];
  let count = 0;
  for (let start = 0; start < dilated.length; start++) {
    if (!dilated[start] || labels[start] !== -1) continue;
    labels[start] = count;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (y > 0) visit(i - width);
      if (y < height - 1) visit(i + width);
    }
    count++;
  }

  function visit(j: number) {
    if (dilated[j] && labels[j] === -1) {
      labels[j] = count;
      stack.push(j);
    }
  }

  const boxes: (InkBox | null)[] = new Array(count).fill(null);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width;
    const y = (i - x) / width;
    const box = boxes[labels[i]];
    if (box) {
      box.x0 = Math.min(box.x0, x);
      box.y0 = Math.min(box.y0, y);
      box.x1 = Math.max(box.x1, x + 1);
      box.y1 = Math.max(box.y1, y + 1);
    } else {
      boxes[labels[i]] = { x0: x, y0: y, x1: x + 1, y1: y + 1 };
    }
  }
  return boxes.filter((box): box is InkBox => box !== null);
}

/** Separable square dilation: each ink pixel spreads `radius` pixels in every direction. */
function dilate(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  if (radius <= 0) return mask;
  const horizontal = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let lastInk = -Infinity;
    for (let x = 0; x < width; x++) {
      if (mask[row + x]) lastInk = x;
      if (x - lastInk <= radius) horizontal[row + x] = 1;
    }
    lastInk = Infinity;
    for (let x = width - 1; x >= 0; x--) {
      if (mask[row + x]) lastInk = x;
      if (lastInk - x <= radius) horizontal[row + x] = 1;
    }
  }
  const result = new Uint8Array(mask.length);
  for (let x = 0; x < width; x++) {
    let lastInk = -Infinity;
    for (let y = 0; y < height; y++) {
      if (horizontal[y * width + x]) lastInk = y;
      if (y - lastInk <= radius) result[y * width + x] = 1;
    }
    lastInk = Infinity;
    for (let y = height - 1; y >= 0; y--) {
      if (horizontal[y * width + x]) lastInk = y;
      if (lastInk - y <= radius) result[y * width + x] = 1;
    }
  }
  return result;
}
