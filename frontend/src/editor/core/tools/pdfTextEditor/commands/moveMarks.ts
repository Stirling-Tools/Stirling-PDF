import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { overlapDepth } from "@editor/tools/pdfTextEditor/commands/pushRunsBelow";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { PdfiumAnnotationReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumAnnotationReader";
import type { PageRect } from "@editor/tools/pdfTextEditor/types";
import {
  SCRATCH,
  scratchPtr,
} from "@editor/tools/pdfTextEditor/util/wasmScratch";

/** Bounds a pathological page; PdfiumAnnotationReader stops at the same count. */
const MAX_ANNOTS = 2000;
const MOVED_PT = 0.01;
/** Subtypes with points of their own beside /Rect (Line, Polygon, PolyLine, Ink), and Popup, which is where its window is. */
const PLACED_OTHERWISE: ReadonlySet<number> = new Set([4, 7, 8, 15, 16]);

/** Where the text and pictures of `page` are, for moveMarks to compare with later. */
export function contentPlaces(page: Page): Map<string, PageRect> {
  return new Map(
    [...page.runs, ...page.images].map(({ id, bounds }) => [id, bounds]),
  );
}

/**
 * Moves each link, highlight or comment with the text or picture it is on,
 * where that has moved since `before`, and returns what puts them back. One
 * that is also on text that did not move alike stays, as do drawn lines.
 */
export function moveMarks(
  doc: EditorDocument,
  page: Page,
  before: ReadonlyMap<string, PageRect>,
): () => void {
  const m = doc.module;
  const places = [...page.runs, ...page.images].flatMap((item) => {
    const was = before.get(item.id);
    if (!was) return [];
    const by = [item.bounds.x - was.x, item.bounds.y - was.y];
    const moved = by.some((distance) => Math.abs(distance) > MOVED_PT);
    // A picture that stays may be the background of the whole page.
    return moved || "text" in item ? [{ was, by, moved }] : [];
  });
  const old = new Map<number, number[][]>();
  if (places.some(({ moved }) => moved))
    eachMark(m, page, (annot, index) => {
      const values = read(m, annot);
      const [x, top, right, y] = values[0];
      const rect = { x, y, width: right - x, height: top - y };
      const [on, ...rest] = places.filter(
        ({ was }) =>
          overlapDepth(rect, was) > Math.min(rect.height, was.height) / 2,
      );
      const alike = rest.every(({ by }) =>
        by.every((distance, i) => Math.abs(distance - on.by[i]) <= MOVED_PT),
      );
      if (!on?.moved || !alike) return;
      old.set(index, values);
      const shifted = (at: number, i: number) => at + on.by[i % 2];
      write(
        m,
        annot,
        values.map((each) => each.map(shifted)),
      );
    });
  if (old.size === 0) return () => {};
  PdfiumAnnotationReader.populate(m, page);
  return () => {
    eachMark(m, page, (annot, index) => write(m, annot, old.get(index) ?? []));
    PdfiumAnnotationReader.populate(m, page);
  };
}

function eachMark(
  m: WrappedPdfiumModule,
  page: Page,
  use: (annot: number, index: number) => void,
): void {
  const count = Math.min(m.FPDFPage_GetAnnotCount(page.pagePtr), MAX_ANNOTS);
  for (let index = 0; index < count; index++) {
    const annot = m.FPDFPage_GetAnnot(page.pagePtr, index);
    if (!annot) continue;
    const callout = m.EPDFAnnot_GetCalloutLineCount(annot) > 0;
    if (!callout && !PLACED_OTHERWISE.has(m.FPDFAnnot_GetSubtype(annot)))
      use(annot, index);
    m.FPDFPage_CloseAnnot(annot);
  }
}

type Access = (annot: number, buf: number) => unknown;
/** How many floats, x and y in turn, and what reads and writes them. */
type Coordinates = [count: number, get: Access, set: Access];

// What says where an annotation is, its /Rect first. Its appearance is drawn into that.
function coordinates(m: WrappedPdfiumModule, annot: number): Coordinates[] {
  const quads = Math.max(0, m.FPDFAnnot_CountAttachmentPoints(annot));
  return [
    [4, m.FPDFAnnot_GetRect, m.FPDFAnnot_SetRect],
    [4, m.EPDFAnnot_GetUnrotatedRect, m.EPDFAnnot_SetUnrotatedRect],
    ...Array.from({ length: quads }, (_, i): Coordinates => [
      8,
      (a, buf) => m.FPDFAnnot_GetAttachmentPoints(a, i, buf),
      (a, buf) => m.FPDFAnnot_SetAttachmentPoints(a, i, buf),
    ]),
  ];
}

function read(m: WrappedPdfiumModule, annot: number): number[][] {
  return coordinates(m, annot).map(([count, get]) => {
    const buf = scratchPtr(m, SCRATCH.annotPoints, count * 4);
    return get(annot, buf)
      ? Array.from({ length: count }, (_, i) =>
          m.pdfium.getValue(buf + i * 4, "float"),
        )
      : [];
  });
}

function write(
  m: WrappedPdfiumModule,
  annot: number,
  values: readonly (readonly number[])[],
): void {
  coordinates(m, annot).forEach(([count, , set], k) => {
    if (!values[k]?.length) return;
    const buf = scratchPtr(m, SCRATCH.annotPoints, count * 4);
    values[k].forEach((value, i) =>
      m.pdfium.setValue(buf + i * 4, value, "float"),
    );
    set(annot, buf);
  });
}
