import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { removeAndDestroyObject } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { RENDER_MODE_INVISIBLE } from "@editor/tools/pdfTextEditor/types";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";

const PAGEOBJ_TEXT = 1;
const PAGEOBJ_FORM = 5;
const MAX_DEPTH = 8;

interface ObjectWalk {
  FPDFTextObj_GetTextRenderMode?: (obj: number) => number;
  FPDFFormObj_CountObjects?: (form: number) => number;
  FPDFFormObj_GetObject?: (form: number, index: number) => number;
}

function invisibleText(m: WrappedPdfiumModule, obj: number): boolean {
  const walk = m as unknown as ObjectWalk;
  return (
    m.FPDFPageObj_GetType(obj) === PAGEOBJ_TEXT &&
    walk.FPDFTextObj_GetTextRenderMode?.(obj) === RENDER_MODE_INVISIBLE
  );
}

// OCRmyPDF draws its text layer as a form holding nothing but invisible text.
function onlyInvisibleText(
  m: WrappedPdfiumModule,
  obj: number,
  depth = 0,
): boolean {
  if (invisibleText(m, obj)) return true;
  const walk = m as unknown as ObjectWalk;
  if (m.FPDFPageObj_GetType(obj) !== PAGEOBJ_FORM || depth > MAX_DEPTH)
    return false;
  const count = walk.FPDFFormObj_CountObjects?.(obj) ?? 0;
  if (count <= 0) return false;
  for (let i = 0; i < count; i++) {
    const child = walk.FPDFFormObj_GetObject?.(obj, i) ?? 0;
    if (!child || !onlyInvisibleText(m, child, depth + 1)) return false;
  }
  return true;
}

function stripOcrText(m: WrappedPdfiumModule, pagePtr: number): void {
  for (let i = m.FPDFPage_CountObjects(pagePtr) - 1; i >= 0; i--) {
    const obj = m.FPDFPage_GetObject(pagePtr, i);
    if (obj && onlyInvisibleText(m, obj))
      removeAndDestroyObject(m, pagePtr, obj);
  }
}

// Turns what the page draws rather than setting /Rotate, as the editor reads text on a turned page backwards.
function turnHalfway(m: WrappedPdfiumModule, page: Page): void {
  const { cropLeft, cropBottom, cropWidth, cropHeight } = page.display;
  const e = 2 * cropLeft + cropWidth;
  const f = 2 * cropBottom + cropHeight;
  for (let i = 0; i < m.FPDFPage_CountObjects(page.pagePtr); i++) {
    const obj = m.FPDFPage_GetObject(page.pagePtr, i);
    if (!obj) continue;
    m.FPDFPageObj_Transform(obj, -1, 0, 0, -1, e, f);
    m.FPDFPageObj_TransformClipPath(obj, -1, 0, 0, -1, e, f);
  }
}

async function rewritePages(
  blob: Blob,
  pages: number[],
  edit: (m: WrappedPdfiumModule, page: Page) => void,
): Promise<Blob> {
  const scratch = await EditorDocument.open(
    new Uint8Array(await blob.arrayBuffer()),
  );
  try {
    for (const index of pages) {
      if (index >= scratch.pageCount) continue;
      const page = scratch.page(index);
      edit(scratch.module, page);
      page.markDirty();
      page.markNeedsGenerate();
    }
    return await exportToBlob(scratch);
  } finally {
    scratch.dispose();
  }
}

/** The document without the OCR text of pages whose OCR missed or garbled their scan, so OCR reads them afresh. */
export async function withoutUnreliableOcr(
  doc: EditorDocument,
  blob: Blob,
): Promise<Blob> {
  const unreliable = Array.from({ length: doc.pageCount }, (_, i) => i).filter(
    (i) => doc.page(i).misreadOcr || doc.page(i).garbledOcr,
  );
  if (unreliable.length === 0) return blob;
  return rewritePages(blob, unreliable, (m, page) =>
    stripOcrText(m, page.pagePtr),
  );
}

/** The pages without their OCR text and turned upside down, for a read of a page scanned upside down. */
export function turnedWithoutOcr(blob: Blob, pages: number[]): Promise<Blob> {
  return rewritePages(blob, pages, (m, page) => {
    stripOcrText(m, page.pagePtr);
    turnHalfway(m, page);
  });
}

/** The pages turned half way round, text and all. */
export function turnedHalfway(blob: Blob, pages: number[]): Promise<Blob> {
  return rewritePages(blob, pages, turnHalfway);
}

/** Of the given pages, those whose OCR text reads as garbled. */
export async function garbledPages(
  blob: Blob,
  pages: number[],
): Promise<number[]> {
  const scratch = await EditorDocument.open(
    new Uint8Array(await blob.arrayBuffer()),
  );
  try {
    return pages.filter((index) => {
      if (index >= scratch.pageCount) return false;
      const page = scratch.page(index);
      PdfiumTextReader.populate(scratch, page);
      return page.garbledOcr;
    });
  } finally {
    scratch.dispose();
  }
}
