/**
 * Reads what each page of a document draws, for auto crop: the ink, grouped
 * into lines and paragraphs, and which of it is a running header, footer,
 * page number or watermark. Ink is found by rendering each page small, so
 * pictures, rules and scanned pages count as content, not only text.
 * Furniture comes from the text layer through recogniseFurniture; pages with
 * no text layer are matched by position later, in utils/autoCrop.
 */
import type {
  PDFDocumentProxy,
  PDFPageProxy,
} from "pdfjs-dist/types/src/display/api";
import {
  recogniseFurniture,
  type FurniturePage,
} from "@editor/tools/pdfTextEditor/util/pageFurniture";
import type { Furniture } from "@editor/tools/pdfTextEditor/model/artifactKind";
import type { DisplayTransformData } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import {
  dropLoneInk,
  findInkBlobs,
  inkThreshold,
  type ContentBlob,
  type ContentKind,
  type PageContent,
} from "@editor/utils/autoCrop";
import type { ViewRect } from "@editor/utils/pageCrops";

/** Render scale for finding ink: 72 dpi, so a point is a pixel. */
const INK_SCALE = 1;
/** Ink this close, in rendered pixels, joins one patch: 6 pt, about a word space at 10 pt. */
const JOIN_RADIUS = 6;
/** Share of the font size a glyph can reach below its baseline. */
const DESCENT = 0.25;
/** Ink touching the page edge along more than this share of it may be a scanner's shadow. */
const SCAN_BORDER_SHARE = 0.5;
/**
 * Deepest a scanner's shadow reaches in from the edge, as a share of the page
 * across it: about 17 mm on A4. A deeper patch is content, such as a
 * full-bleed photo or banner.
 */
const SCAN_BORDER_MAX_DEPTH = 0.08;
/** How far, in points, ink may sit outside a header's or page number's text box and still belong to it. */
const FURNITURE_PAD = 3;

const FURNITURE_KIND: Record<Furniture, ContentKind> = {
  Header: "header",
  Footer: "footer",
  PageNum: "pageNumber",
  Watermark: "watermark",
};

interface TextRun {
  id: string;
  text: string;
  /** In view space. */
  rect: ViewRect;
  matrix: { a: number; b: number; c: number; d: number; e: number; f: number };
}

function isTextItem(
  item: unknown,
): item is { str: string; transform: number[]; width: number } {
  return (
    typeof item === "object" &&
    item !== null &&
    "str" in item &&
    "transform" in item &&
    "width" in item
  );
}

function multiply(m: number[], n: number[]): number[] {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

async function readTextRuns(page: PDFPageProxy): Promise<TextRun[]> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const runs: TextRun[] = [];
  content.items.forEach((item, index) => {
    if (!isTextItem(item) || !item.str.trim()) return;
    const t = multiply(viewport.transform, item.transform);
    const size = Math.hypot(t[2], t[3]);
    const length = item.width * (Math.hypot(t[0], t[1]) / Math.max(size, 1e-6));
    const horizontal = Math.abs(t[1]) <= Math.abs(t[0]);
    const rect: ViewRect = horizontal
      ? { x: t[4], y: t[5] - size, width: length, height: size }
      : { x: t[4] - size, y: t[5] - length, width: size, height: length };
    runs.push({
      id: String(index),
      text: item.str,
      rect,
      // Back to y-up, the orientation recogniseFurniture reads angles in.
      matrix: {
        a: t[0],
        b: -t[1],
        c: t[2],
        d: -t[3],
        e: t[4],
        f: viewport.height - t[5],
      },
    });
  });
  return runs;
}

function identityDisplay(width: number, height: number): DisplayTransformData {
  return {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
    cropLeft: 0,
    cropBottom: 0,
    cropWidth: width,
    cropHeight: height,
    rotate: 0,
    displayWidth: width,
    displayHeight: height,
  };
}

function furniturePage(
  pageIndex: number,
  size: { width: number; height: number },
  runs: readonly TextRun[],
): FurniturePage {
  return {
    pageIndex,
    display: identityDisplay(size.width, size.height),
    runs: runs.map((run) => ({
      id: run.id,
      text: run.text,
      bounds: {
        x: run.rect.x,
        y: size.height - run.rect.y - run.rect.height,
        width: run.rect.width,
        height: run.rect.height,
      },
      matrix: run.matrix,
      fill: { r: 0, g: 0, b: 0, a: 255 },
    })),
  };
}

async function renderInkMask(
  page: PDFPageProxy,
  canvas: HTMLCanvasElement,
): Promise<{ mask: Uint8Array; width: number; height: number }> {
  const viewport = page.getViewport({ scale: INK_SCALE });
  const width = Math.max(1, Math.round(viewport.width));
  const height = Math.max(1, Math.round(viewport.height));
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas 2D context unavailable");
  context.fillStyle = "white";
  context.fillRect(0, 0, width, height);
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  const pixels = context.getImageData(0, 0, width, height).data;
  const luminance = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < luminance.length; i++) {
    const o = i * 4;
    const value = Math.round(
      0.299 * pixels[o] + 0.587 * pixels[o + 1] + 0.114 * pixels[o + 2],
    );
    luminance[i] = value;
    histogram[value]++;
  }
  const threshold = inkThreshold(histogram);
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    if (luminance[i] < threshold) mask[i] = 1;
  }
  return { mask: dropLoneInk(mask, width, height), width, height };
}

/** A thin strip of ink along a page edge: the shadow a scanner leaves, not content. */
export function isScanBorder(
  rect: ViewRect,
  size: { width: number; height: number },
): boolean {
  const touches = {
    left: rect.x <= 1,
    top: rect.y <= 1,
    right: rect.x + rect.width >= size.width - 1,
    bottom: rect.y + rect.height >= size.height - 1,
  };
  const sideStrip =
    (touches.left || touches.right) &&
    rect.height >= size.height * SCAN_BORDER_SHARE &&
    rect.width <= size.width * SCAN_BORDER_MAX_DEPTH;
  const endStrip =
    (touches.top || touches.bottom) &&
    rect.width >= size.width * SCAN_BORDER_SHARE &&
    rect.height <= size.height * SCAN_BORDER_MAX_DEPTH;
  return sideStrip || endStrip;
}

function overlaps(a: ViewRect, b: ViewRect, pad: number): boolean {
  return (
    a.x < b.x + b.width + pad &&
    b.x - pad < a.x + a.width &&
    a.y < b.y + b.height + pad &&
    b.y - pad < a.y + a.height
  );
}

/** A run's box with room for descenders, so a crop pinned to it never clips the bottom of the glyphs. */
function glyphRect(run: TextRun): ViewRect {
  const { rect } = run;
  const horizontal = rect.width >= rect.height || run.text.length < 2;
  return horizontal ? { ...rect, height: rect.height * (1 + DESCENT) } : rect;
}

function unionInto(rect: ViewRect, other: ViewRect): ViewRect {
  const x = Math.min(rect.x, other.x);
  const y = Math.min(rect.y, other.y);
  return {
    x,
    y,
    width: Math.max(rect.x + rect.width, other.x + other.width) - x,
    height: Math.max(rect.y + rect.height, other.y + other.height) - y,
  };
}

/**
 * Text comes from the text layer, which measures glyphs exactly; ink adds
 * what the text layer has no record of (pictures, rules, scanned pages). Ink
 * over a header, footer, page number or watermark joins that item, so the
 * item is never also counted as body.
 */
function classifyBlobs(
  inkRects: readonly ViewRect[],
  runs: readonly TextRun[],
  marked: Map<string, Furniture> | undefined,
): ContentBlob[] {
  const special: ContentBlob[] = [];
  const blobs: ContentBlob[] = [];
  for (const run of runs) {
    const furniture = marked?.get(run.id);
    const blob = {
      rect: glyphRect(run),
      kind: furniture ? FURNITURE_KIND[furniture] : "body",
    };
    (furniture ? special : blobs).push(blob);
  }
  for (const rect of inkRects) {
    const owner = special.find((item) =>
      overlaps(rect, item.rect, FURNITURE_PAD),
    );
    if (owner) owner.rect = unionInto(owner.rect, rect);
    else blobs.push({ rect, kind: "body" });
  }
  return [...special, ...blobs];
}

/**
 * Analyses every page. Reads all text first, since a header is only a header
 * when other pages repeat it, then renders each page for its ink. Yields to
 * the browser between pages; `signal` stops it early.
 */
export async function analysePages(
  pdf: PDFDocumentProxy,
  options: {
    signal?: AbortSignal;
    /** Share of the work done, 0 to 1. Reading text is the first quarter. */
    onProgress?: (fraction: number) => void;
    /**
     * 0-based pages to analyse; every page when absent. Text is still read
     * from every page, since a running header is found by repeating.
     */
    pages?: readonly number[];
  } = {},
): Promise<PageContent[]> {
  const { signal, onProgress } = options;
  const total = pdf.numPages;
  const sizes: { width: number; height: number }[] = [];
  const runsByPage: TextRun[][] = [];

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const page = await pdf.getPage(i + 1);
    const viewport = page.getViewport({ scale: 1 });
    sizes.push({ width: viewport.width, height: viewport.height });
    runsByPage.push(await readTextRuns(page));
    page.cleanup();
    onProgress?.(((i + 1) / total) * 0.25);
  }

  const furnitureIds = recogniseFurniture(
    runsByPage.map((runs, i) => furniturePage(i, sizes[i], runs)),
    total,
  );

  const targets = (
    options.pages ?? Array.from({ length: total }, (_, i) => i)
  ).filter((i) => i >= 0 && i < total);
  const canvas = document.createElement("canvas");
  const pages: PageContent[] = [];
  try {
    for (const [done, i] of targets.entries()) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const page = await pdf.getPage(i + 1);
      const { mask, width, height } = await renderInkMask(page, canvas);
      page.cleanup();
      const size = sizes[i];
      const rects = findInkBlobs(mask, width, height, JOIN_RADIUS)
        .map((box) => ({
          x: box.x0 / INK_SCALE,
          y: box.y0 / INK_SCALE,
          width: (box.x1 - box.x0) / INK_SCALE,
          height: (box.y1 - box.y0) / INK_SCALE,
        }))
        .filter((rect) => !isScanBorder(rect, size));
      const content: PageContent = {
        pageIndex: i,
        size,
        blobs: classifyBlobs(rects, runsByPage[i], furnitureIds.get(i)),
        hasTextLayer: runsByPage[i].length > 0,
      };
      pages.push(content);
      onProgress?.(0.25 + ((done + 1) / targets.length) * 0.75);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
  return pages;
}
