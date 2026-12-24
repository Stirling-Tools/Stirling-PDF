/**
 * Reads what each page of a document draws, for auto crop: the ink, grouped
 * into lines and paragraphs, and which of it is a running header, footer,
 * page number or watermark. Ink is found by rendering each page small, so
 * pictures, rules and scanned pages count as content, not only text. The
 * reading itself is utils/pdfiumPageContent, run in the render worker.
 * Furniture comes from the text layer through recogniseFurniture; pages with
 * no text layer are matched by position later, in utils/autoCrop.
 */
import {
  recogniseFurniture,
  type FurniturePage,
} from "@editor/tools/pdfTextEditor/util/pageFurniture";
import type { Furniture } from "@editor/tools/pdfTextEditor/model/artifactKind";
import type { DisplayTransformData } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import type {
  ContentBlob,
  ContentKind,
  PageContent,
} from "@editor/utils/autoCrop";
import type { PageGeometry, ViewRect } from "@editor/utils/pageCrops";
import {
  readPageContents,
  type PageReading,
  type PageToRead,
  type TextRun,
} from "@editor/utils/pdfiumPageContent";
import {
  canRenderInWorker,
  readPagesInWorker,
  releaseWorkerDocument,
  RenderWorkerUnavailable,
} from "@editor/services/pdfRenderWorkerClient";
import {
  closeDocAndFreeBuffer,
  getPdfiumModule,
  openRawDocumentSafe,
} from "@editor/services/pdfiumService";

/** Pages the worker reads per request; it renders thumbnails between requests. */
const WORKER_BATCH = 4;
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
    runs: runs.map((run, index) => ({
      id: String(index),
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
  const { rect, upright } = run;
  return upright ? { ...rect, height: rect.height * (1 + DESCENT) } : rect;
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
  for (const [index, run] of runs.entries()) {
    const furniture = marked?.get(String(index));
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

interface PageReader {
  pageCount: number;
  /** Most pages to ask for at once. */
  batch: number;
  read: (pages: readonly PageToRead[]) => Promise<PageReading[]>;
  close: () => void;
}

let nextReader = 1;

async function openWorkerReader(
  source: Blob,
  password: string,
): Promise<PageReader> {
  const key = `crop-analysis-${nextReader++}`;
  const { pageCount } = await readPagesInWorker(key, source, password, []);
  return {
    pageCount,
    batch: WORKER_BATCH,
    read: async (pages) =>
      (await readPagesInWorker(key, source, password, pages)).readings,
    close: () => releaseWorkerDocument(key),
  };
}

async function openMainThreadReader(
  source: Blob,
  password: string,
): Promise<PageReader> {
  const m = await getPdfiumModule();
  const docPtr = await openRawDocumentSafe(
    await source.arrayBuffer(),
    password || undefined,
  );
  return {
    pageCount: m.FPDF_GetPageCount(docPtr),
    batch: 1,
    read: async (pages) => {
      // Lets the browser paint between pages.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return readPageContents(m, docPtr, pages);
    },
    close: () => closeDocAndFreeBuffer(m, docPtr),
  };
}

async function openReader(source: Blob, password: string): Promise<PageReader> {
  if (canRenderInWorker()) {
    try {
      return await openWorkerReader(source, password);
    } catch (error) {
      if (!(error instanceof RenderWorkerUnavailable)) throw error;
    }
  }
  return openMainThreadReader(source, password);
}

export interface AnalysedPage extends PageContent {
  geometry: PageGeometry;
}

/**
 * Analyses `pages` (0-based; every page when absent) of a PDF. Every page is
 * read for its text either way, since a header is only a header when other
 * pages repeat it. `signal` stops it early, with an AbortError.
 */
export async function analysePages(
  pdf: Blob,
  options: {
    password?: string;
    signal?: AbortSignal;
    pages?: readonly number[];
  } = {},
): Promise<AnalysedPage[]> {
  const { password = "", signal, pages } = options;
  const wanted = pages && new Set(pages);
  const throwIfAborted = () => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  };
  throwIfAborted();
  const reader = await openReader(pdf, password);
  const readings: PageReading[] = [];
  try {
    while (readings.length < reader.pageCount) {
      throwIfAborted();
      const start = readings.length;
      const count = Math.min(reader.batch, reader.pageCount - start);
      const batch = Array.from({ length: count }, (_, i) => ({
        index: start + i,
        withInk: wanted?.has(start + i) ?? true,
      }));
      readings.push(...(await reader.read(batch)));
    }
  } finally {
    reader.close();
  }

  const furniture = recogniseFurniture(
    readings.map(({ size, runs }, i) => furniturePage(i, size, runs)),
    readings.length,
  );
  return readings.flatMap(({ geometry, size, runs, ink }, pageIndex) => {
    if (!ink) return [];
    const patches = ink.filter((rect) => !isScanBorder(rect, size));
    return [
      {
        pageIndex,
        size,
        geometry,
        blobs: classifyBlobs(patches, runs, furniture.get(pageIndex)),
        hasTextLayer: runs.length > 0,
      },
    ];
  });
}
