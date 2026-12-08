import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { removeAndDestroyObject } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { RENDER_MODE_INVISIBLE } from "@editor/tools/pdfTextEditor/types";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";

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

/** The document with the OCR text of pages whose OCR missed their scan removed, so OCR reads them afresh. */
export async function withoutMisreadOcr(
  doc: EditorDocument,
  blob: Blob,
): Promise<Blob> {
  const misread = Array.from({ length: doc.pageCount }, (_, i) => i).filter(
    (i) => doc.page(i).misreadOcr,
  );
  if (misread.length === 0) return blob;
  const scratch = await EditorDocument.open(
    new Uint8Array(await blob.arrayBuffer()),
  );
  try {
    const m = scratch.module;
    for (const index of misread) {
      const page = scratch.page(index);
      for (let i = m.FPDFPage_CountObjects(page.pagePtr) - 1; i >= 0; i--) {
        const obj = m.FPDFPage_GetObject(page.pagePtr, i);
        if (obj && onlyInvisibleText(m, obj))
          removeAndDestroyObject(m, page.pagePtr, obj);
      }
      page.markDirty();
      page.markNeedsGenerate();
    }
    return await exportToBlob(scratch);
  } finally {
    scratch.dispose();
  }
}
