// Reads one page: viewport, words, operator list scan and annotations.
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api.js';
import type { Matrix, Rect } from './geometry.js';
import { scanOperators, type OpScan } from './oplist.js';
import { loadPdfJs } from './pdfjs.js';
import { extractWords, fontInfo, type FontInfo, type Word } from './text.js';

export interface PageScan {
  page: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  view: Matrix;
  bounds: Rect;
  words: Word[];
  chars: number;
  badChars: number;
  ops: OpScan;
  annotations: Array<Record<string, unknown>>;
  ms: number;
}

export async function scanPage(doc: PDFDocumentProxy, pageNo: number): Promise<PageScan> {
  const started = performance.now();
  const pdfjs = await loadPdfJs();
  const page = await doc.getPage(pageNo);
  const viewport = page.getViewport({ scale: 1 });
  const view = viewport.transform as Matrix;
  const bounds = { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height };
  // Operator list first: it loads the fonts that bold detection reads.
  const opList = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
  const ops = scanOperators(opList as never, pdfjs.OPS as unknown as Record<string, number>, view, bounds);
  const content = await page.getTextContent();
  const cache = new Map<string, FontInfo>();
  const fonts = (name: string) => {
    if (!cache.has(name)) cache.set(name, fontInfo(page.commonObjs as never, name));
    return cache.get(name)!;
  };
  const text = extractWords(content.items, content.styles as never, view, fonts);
  const annotations = (await page.getAnnotations()) as Array<Record<string, unknown>>;
  const rotation = (((page.rotate % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  page.cleanup();
  return {
    page: pageNo,
    width: viewport.width,
    height: viewport.height,
    rotation,
    view,
    bounds,
    words: text.words,
    chars: text.chars,
    badChars: text.badChars,
    ops,
    annotations,
    ms: performance.now() - started,
  };
}

export async function scanAll(doc: PDFDocumentProxy, onPage?: (page: number, total: number) => void): Promise<PageScan[]> {
  const out: PageScan[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    out.push(await scanPage(doc, i));
    onPage?.(i, doc.numPages);
  }
  return out;
}
