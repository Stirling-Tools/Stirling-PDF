import { resolvePageSelection } from "@editor/utils/pageSelection";
import { PDFBounds, Rectangle } from "@editor/utils/cropCoordinates";

/** Rendering every page of a long document would stall the crop panel; past this,
 *  pages are sampled evenly, which still shows where content drifts. */
export const MAX_OVERLAY_PAGES = 50;

/**
 * The one-based pages to blend into the crop preview: the pages the crop applies to,
 * read as the backend reads them, thinned evenly to at most `maxPages`, always keeping
 * the first and last.
 * An empty or unparseable selection means every page.
 */
export function selectOverlayPages(
  pageSelection: string,
  totalPages: number,
  maxPages: number = MAX_OVERLAY_PAGES,
): number[] {
  if (totalPages < 1 || maxPages < 1) return [];

  let pages = resolvePageSelection(pageSelection, totalPages);
  if (pages.length === 0) {
    pages = Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  if (pages.length <= maxPages) return pages;
  if (maxPages === 1) return [pages[0]];

  const step = (pages.length - 1) / (maxPages - 1);
  return Array.from(
    { length: maxPages },
    (_, i) => pages[Math.round(i * step)],
  );
}

/**
 * Where a page of `pageWidth` x `pageHeight` points lands in the preview, in pixels
 * relative to the thumbnail's top-left corner. Pages share the PDF origin at the
 * bottom-left, as the crop coordinates do, so a larger page overflows the top and
 * right edges instead of shifting the others.
 */
export function overlayPagePlacement(
  pageWidth: number,
  pageHeight: number,
  bounds: PDFBounds,
): Rectangle {
  const width = pageWidth * bounds.scale;
  const height = pageHeight * bounds.scale;
  return {
    x: 0,
    y: bounds.thumbnailHeight - height,
    width,
    height,
  };
}
