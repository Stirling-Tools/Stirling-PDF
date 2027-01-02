import { analysePages } from "@editor/services/cropPageAnalysis";
import {
  clearPageCrop,
  closeDocAndFreeBuffer,
  croppedPageIndices,
  getPdfiumModule,
  openRawDocumentSafe,
  saveRawDocument,
  setPageCrop,
} from "@editor/services/pdfiumService";
import {
  autoCropRects,
  type AutoCropSettings,
  type FurnitureMode,
} from "@editor/utils/autoCrop";
import type { PageCrop } from "@editor/components/pageTracks/types";
import { viewRectToPageCrop } from "@editor/components/pageTracks/pageCrop";

export type AutoCropMargin = "small" | "medium" | "large";
export type AutoCropPages = "all" | "selected";

/** The choices the Auto crop settings panel offers. */
export interface AutoCropOptions {
  margin: AutoCropMargin;
  /** "pin" keeps headers, footers and page numbers at the crop's edge; "drop" crops them out. */
  furniture: Extract<FurnitureMode, "pin" | "drop">;
  /** "selected" falls back to every page while nothing is selected. */
  pages: AutoCropPages;
  /** Re-crops pages that already have a crop, from the whole page; otherwise they are left as they are. */
  overwrite: boolean;
}

export const DEFAULT_AUTO_CROP_OPTIONS: AutoCropOptions = {
  margin: "medium",
  furniture: "pin",
  pages: "all",
  overwrite: false,
};

/** In points: about 3 mm, 6 mm (a quarter inch) and 13 mm (half an inch). */
const MARGIN_POINTS: Record<AutoCropMargin, number> = {
  small: 9,
  medium: 18,
  large: 36,
};

function settingsFor(options: AutoCropOptions): AutoCropSettings {
  const margin = MARGIN_POINTS[options.margin];
  return {
    margins: { top: margin, bottom: margin, left: margin, right: margin },
    furniture: options.furniture,
    minMarkSize: 4,
    sameSize: false,
  };
}

/**
 * Each page's crop to its content, keyed by zero-based page index, for the
 * pages in `pageIndices` (every page when omitted). Blank pages get no entry.
 * Every page is read for its text either way, so a running header is told
 * from body text. `password` opens a PDF that has a user password.
 */
export async function autoCropPageCrops(
  pdf: Blob,
  options: AutoCropOptions,
  pageIndices?: readonly number[],
  signal?: AbortSignal,
  password?: string,
): Promise<Map<number, PageCrop>> {
  const pages = await analysePages(pdf, {
    password,
    signal,
    pages: pageIndices,
  });
  const rects = autoCropRects(pages, settingsFor(options));
  const crops = new Map<number, PageCrop>();
  for (const { pageIndex, geometry } of pages) {
    const rect = rects.get(pageIndex);
    if (rect) crops.set(pageIndex, viewRectToPageCrop(rect, geometry));
  }
  return crops;
}

/**
 * `file` with each page's crop box narrowed to its content. A page that is
 * already cropped is left as it is, unless `options.overwrite`, which crops
 * it again from the whole page. Returns `file` itself when no page changes.
 */
export async function autoCropPdfFile(
  file: File,
  options: AutoCropOptions,
  signal?: AbortSignal,
): Promise<File> {
  const pdfium = await getPdfiumModule();
  const docPtr = await openRawDocumentSafe(await file.arrayBuffer());
  try {
    const cropped = new Set(await croppedPageIndices(docPtr));
    let analysed: Blob = file;
    let pages: number[] | undefined;
    if (options.overwrite && cropped.size > 0) {
      analysed = await withCropsCleared(file, cropped);
    } else if (cropped.size > 0) {
      pages = Array.from(
        { length: pdfium.FPDF_GetPageCount(docPtr) },
        (_, i) => i,
      ).filter((i) => !cropped.has(i));
      if (pages.length === 0) return file;
    }
    const crops = await autoCropPageCrops(analysed, options, pages, signal);
    if (crops.size === 0) return file;
    for (const [index, crop] of crops) {
      if (cropped.has(index)) await clearPageCrop(docPtr, index);
      await setPageCrop(docPtr, index, crop);
    }
    const bytes = await saveRawDocument(docPtr);
    return new File([bytes], file.name, { type: "application/pdf" });
  } finally {
    closeDocAndFreeBuffer(pdfium, docPtr);
  }
}

/** A copy of `pdf` with these pages' crops cleared, for reading their whole page. */
async function withCropsCleared(
  pdf: Blob,
  pages: ReadonlySet<number>,
): Promise<Blob> {
  const pdfium = await getPdfiumModule();
  const docPtr = await openRawDocumentSafe(await pdf.arrayBuffer());
  try {
    for (const index of pages) await clearPageCrop(docPtr, index);
    return new Blob([await saveRawDocument(docPtr)]);
  } finally {
    closeDocAndFreeBuffer(pdfium, docPtr);
  }
}
