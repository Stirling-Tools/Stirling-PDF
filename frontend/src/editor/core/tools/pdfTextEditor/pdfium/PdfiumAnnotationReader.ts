import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  type AnnotationBox,
  annotationKindFor,
} from "@editor/tools/pdfTextEditor/model/AnnotationBox";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import {
  SCRATCH,
  scratchPtr,
} from "@editor/tools/pdfTextEditor/util/wasmScratch";

// The canvas renders with FPDF_ANNOT, but the editor model walks page objects
// only - so FreeText/widget/stamp text is visible and completely uneditable.
// Reading the boxes lets the UI outline them and say why, and the review
// select them to tag.

interface AnnotModule {
  FPDFPage_GetAnnotCount?: (page: number) => number;
  FPDFPage_GetAnnot?: (page: number, index: number) => number;
  FPDFPage_CloseAnnot?: (annot: number) => void;
  FPDFAnnot_GetSubtype?: (annot: number) => number;
  FPDFAnnot_GetFlags?: (annot: number) => number;
  FPDFAnnot_GetRect?: (annot: number, rect: number) => boolean;
  EPDFAnnot_GetRect?: (annot: number, rect: number) => boolean;
}

/** Hard cap so a pathological page can't stall the reader. */
const MAX_ANNOTS = 2000;
/** /F bits for an annotation no reader shows (ISO 32000-1 12.5.3): Hidden, NoView. */
const UNSHOWN = 2 | 32;

export class PdfiumAnnotationReader {
  static populate(m: WrappedPdfiumModule, page: Page): void {
    const mod = m as unknown as AnnotModule;
    if (
      !mod.FPDFPage_GetAnnotCount ||
      !mod.FPDFPage_GetAnnot ||
      !mod.FPDFAnnot_GetSubtype ||
      !mod.FPDFPage_CloseAnnot
    ) {
      page.setAnnotations([]);
      return;
    }
    const getRect = mod.EPDFAnnot_GetRect ?? mod.FPDFAnnot_GetRect;
    if (!getRect) {
      page.setAnnotations([]);
      return;
    }

    let count = 0;
    try {
      count = mod.FPDFPage_GetAnnotCount(page.pagePtr);
    } catch {
      page.setAnnotations([]);
      return;
    }

    const out: AnnotationBox[] = [];
    const rectBuf = scratchPtr(m, SCRATCH.annotRect, 16);
    for (let i = 0; i < Math.min(count, MAX_ANNOTS); i++) {
      const annot = mod.FPDFPage_GetAnnot(page.pagePtr, i);
      if (!annot) continue;
      try {
        const kind = annotationKindFor(mod.FPDFAnnot_GetSubtype(annot));
        if (!kind) continue;
        if (((mod.FPDFAnnot_GetFlags?.(annot) ?? 0) & UNSHOWN) !== 0) continue;
        if (!getRect(annot, rectBuf)) continue;
        const left = m.pdfium.getValue(rectBuf, "float");
        const top = m.pdfium.getValue(rectBuf + 4, "float");
        const right = m.pdfium.getValue(rectBuf + 8, "float");
        const bottom = m.pdfium.getValue(rectBuf + 12, "float");
        const x = Math.min(left, right);
        const y = Math.min(top, bottom);
        const width = Math.abs(right - left);
        const height = Math.abs(top - bottom);
        // Degenerate rects (hidden widgets) would draw a dot over the page.
        if (!(width > 1 && height > 1)) continue;
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          !Number.isFinite(width) ||
          !Number.isFinite(height)
        ) {
          continue;
        }
        out.push({
          id: `p${page.index}-annot-${i}`,
          kind,
          index: i,
          rect: { x, y, width, height },
        });
      } finally {
        mod.FPDFPage_CloseAnnot(annot);
      }
    }
    page.setAnnotations(out);
  }
}
