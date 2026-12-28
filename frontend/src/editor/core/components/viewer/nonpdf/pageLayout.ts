import type { Size } from "@editor/components/viewer/nonpdf/PageImage";

export const PAGE_GAP = 12;

export interface PageLayout {
  /** Top of each page within the column, in pixels. */
  tops: number[];
  sizes: Size[];
  height: number;
  width: number;
}

export function layOutPages(sizes: Size[]): PageLayout {
  const tops: number[] = [];
  let at = PAGE_GAP;
  let width = 0;
  for (const size of sizes) {
    tops.push(at);
    at += size.height + PAGE_GAP;
    width = Math.max(width, size.width);
  }
  return { tops, sizes, height: at, width };
}

/** The last page that starts at or above `y`, or the first page. */
export function pageAt({ tops }: PageLayout, y: number): number {
  let low = 0;
  let high = tops.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (tops[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The page a reader would say they are on: the one mid-window, or the end page at either end. */
export function currentPage(
  layout: PageLayout,
  scrollTop: number,
  viewportHeight: number,
): number {
  if (scrollTop <= 0) return 0;
  if (scrollTop + viewportHeight >= layout.height - 1) {
    return layout.tops.length - 1;
  }
  return pageAt(layout, scrollTop + viewportHeight / 2);
}
