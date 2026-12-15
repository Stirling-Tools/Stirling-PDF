import { useCallback, useEffect, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

/** Rows above and below the viewport kept mounted, so a fast scroll stays filled. */
const OVERSCAN = 3;

/** Read CSS auto-fill columns so virtualisation uses the grid's actual layout. */
function useColumnCount(el: HTMLElement | null): number {
  const [columns, setColumns] = useState(1);
  useEffect(() => {
    if (!el) return;
    const read = () => {
      const template = getComputedStyle(el).gridTemplateColumns;
      const n =
        template === "none" ? 1 : template.split(" ").filter(Boolean).length;
      setColumns(Math.max(1, n));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return columns;
}

/** Lists scroll themselves; the card grid scrolls within its content pane. */
function useScrollParent(el: HTMLElement | null): HTMLElement | null {
  const [parent, setParent] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setParent(
      el?.closest<HTMLElement>(
        ".files-page-list, .files-page-content, .file-editor-content",
      ) ?? null,
    );
  }, [el]);
  return parent;
}

interface VirtualFileRowsOptions {
  /** CSS gap between rows, passed to the virtualizer so measured rows line up with flow layout. */
  gap?: number;
  /** Height of the first row when it holds a single shorter item (e.g. an add-file card). */
  firstRowHeight?: number;
}

interface VirtualFileRows {
  /** The slice to render, or every index when virtualisation is standing down. */
  range: { start: number; end: number };
  /** Height to leave above and below the slice, keeping the scrollbar honest. */
  padTop: number;
  padBottom: number;
  columns: number;
  /** True when the scrolling ancestor has been attached and virtual rows are active. */
  active: boolean;
  setContainer: (el: HTMLDivElement | null) => void;
}

/**
 * Virtualises with flow spacers so CSS auto-fill still owns the grid layout.
 * Renders all entries until the scrolling ancestor has a measured height.
 */
export function useVirtualFileRows(
  itemCount: number,
  rowHeightEstimate: number,
  isGrid: boolean,
  options?: VirtualFileRowsOptions,
): VirtualFileRows {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const scrollParent = useScrollParent(container);
  const measuredColumns = useColumnCount(isGrid ? container : null);
  const columns = isGrid ? measuredColumns : 1;
  const rowCount = Math.ceil(itemCount / columns);
  const gap = options?.gap ?? 0;
  const firstRowHeight = options?.firstRowHeight;

  const getScrollElement = useCallback(() => scrollParent, [scrollParent]);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement,
    estimateSize: (index) =>
      index === 0 && columns === 1 && firstRowHeight
        ? firstRowHeight
        : rowHeightEstimate,
    overscan: OVERSCAN,
    gap,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, rowHeightEstimate, firstRowHeight, gap, columns]);

  const rows = virtualizer.getVirtualItems();
  const active = Boolean(scrollParent) && rows.length > 0;

  if (!active) {
    return {
      range: { start: 0, end: itemCount },
      padTop: 0,
      padBottom: 0,
      columns,
      active: false,
      setContainer,
    };
  }

  const first = rows[0];
  const last = rows[rows.length - 1];
  return {
    range: {
      start: first.index * columns,
      end: Math.min((last.index + 1) * columns, itemCount),
    },
    padTop: first.start,
    padBottom: Math.max(0, virtualizer.getTotalSize() - last.end),
    columns,
    active: true,
    setContainer,
  };
}

// Cache the layout read; a later root font-size change affects only the height estimate.
let rootFontSizePx = 0;

/** Card and row heights including their gap, matching contain-intrinsic-size. */
export function rowHeightPx(isGrid: boolean): number {
  if (rootFontSizePx === 0) {
    rootFontSizePx =
      parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  }
  return isGrid ? 14 * rootFontSizePx : 3 * rootFontSizePx;
}
