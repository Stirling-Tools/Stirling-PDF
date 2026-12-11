import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { ImageObject } from "@editor/tools/pdfTextEditor/model/ImageObject";
import type { PageRect } from "@editor/tools/pdfTextEditor/types";
import { isScanRun } from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { visibleImageBounds } from "@editor/tools/pdfTextEditor/util/imageClip";
import {
  SCRATCH,
  scratchPtr,
} from "@editor/tools/pdfTextEditor/util/wasmScratch";

const SCAN_PAGE_COVERAGE = 0.8;
const MAX_SOLID_FILL_PIXELS = 2;

export function isBackdropImage(
  m: WrappedPdfiumModule,
  page: Page,
  image: ImageObject,
): boolean {
  return isSolidFill(m, image) || isScanBehindText(page, image);
}

function isSolidFill(m: WrappedPdfiumModule, image: ImageObject): boolean {
  const buf = scratchPtr(m, SCRATCH.imagePixelSize, 8);
  if (!m.FPDFImageObj_GetImagePixelSize(image.pdfiumObjPtr, buf, buf + 4)) {
    return false;
  }
  const width = m.pdfium.getValue(buf, "i32");
  const height = m.pdfium.getValue(buf + 4, "i32");
  return (
    width > 0 &&
    height > 0 &&
    (width <= MAX_SOLID_FILL_PIXELS || height <= MAX_SOLID_FILL_PIXELS)
  );
}

function isScanBehindText(page: Page, image: ImageObject): boolean {
  const { cropLeft, cropBottom, cropWidth, cropHeight } = page.display;
  const pageArea = cropWidth * cropHeight;
  if (pageArea <= 0) return false;
  const crop = {
    x: cropLeft,
    y: cropBottom,
    width: cropWidth,
    height: cropHeight,
  };
  const shown = visibleImageBounds(image);
  if (overlapArea(shown, crop) / pageArea < SCAN_PAGE_COVERAGE) {
    return false;
  }
  return page.runs.some(
    (run) =>
      isScanRun(run) &&
      run.text.trim() !== "" &&
      overlapArea(run.bounds, shown) > 0,
  );
}

function overlapArea(a: PageRect, b: PageRect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}
