import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { VisuallyHidden } from "@mantine/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { CopyTextButton } from "@editor/components/viewer/nonpdf/CopyTextButton";
import { FindBar, useFind } from "@editor/components/viewer/nonpdf/FindBar";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";

const ROW_HEIGHT = 28;
const MIN_COLUMN = 64;
const MAX_COLUMN = 360;
const CHAR_WIDTH = 8;
/** A file's own widths allow for less padding than these cells have. */
const CELL_PADDING = 12;
const WIDTH_SAMPLE_ROWS = 200;

/** Zero-based and inclusive at both ends. */
export interface CellRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface GridSource {
  rowCount: number;
  columnCount: number;
  textAt: (row: number, column: number) => string;
  isNumeric: (row: number, column: number) => boolean;
  /** The formula behind a cell, shown beside its value when selected. */
  formulaAt?: (row: number, column: number) => string | undefined;
  rowLabel: (row: number) => string;
  columnLabel: (column: number) => string;
  /** Pixel width the file sets for a column, if any. */
  columnWidth?: (column: number) => number | undefined;
  merges?: readonly CellRange[];
}

interface DataGridProps {
  /** Must be memoised: a new identity re-measures columns and searches again. */
  source: GridSource;
  info: ReactNode;
  controls?: ReactNode;
  centerHeaders?: boolean;
  onHeaderClick?: (column: number) => void;
  sort?: { column: number; ascending: boolean } | null;
  headerIcon?: (column: number) => ReactNode;
}

const sortDirection = (ascending: boolean) =>
  ascending ? "ascending" : "descending";

function estimateColumnWidths(source: GridSource): number[] {
  const sample = Math.min(source.rowCount, WIDTH_SAMPLE_ROWS);
  return Array.from({ length: source.columnCount }, (_, column) => {
    const set = source.columnWidth?.(column);
    if (set) return Math.max(set + CELL_PADDING, 24);
    // Sortable headers also hold an icon, hence the two extra characters.
    let longest = source.columnLabel(column).length + 2;
    for (let row = 0; row < sample; row++) {
      longest = Math.max(longest, source.textAt(row, column).length);
    }
    return Math.min(
      MAX_COLUMN,
      Math.max(MIN_COLUMN, longest * CHAR_WIDTH + 18),
    );
  });
}

/** Virtualised on both axes: a sheet of a million cells keeps a screenful in the DOM. */
export function DataGrid({
  source,
  info,
  controls,
  centerHeaders,
  onHeaderClick,
  sort,
  headerIcon,
}: DataGridProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{
    row: number;
    column: number;
  } | null>(null);
  const [reveal, setReveal] = useState<typeof selected>(null);
  const { rowCount, columnCount } = source;

  const widths = useMemo(() => estimateColumnWidths(source), [source]);
  const rowNumberWidth =
    source.rowLabel(Math.max(0, rowCount - 1)).length * CHAR_WIDTH + 24;

  const rows = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });
  const columns = useVirtualizer({
    horizontal: true,
    count: columnCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => widths[index],
    overscan: 3,
  });

  useEffect(() => {
    columns.measure();
    setSelected(null);
  }, [widths, columns]);

  const find = useFind(
    rowCount * columnCount,
    useCallback(
      (index: number) =>
        source.textAt(Math.floor(index / columnCount), index % columnCount),
      [source, columnCount],
    ),
  );
  const activeCell = find.matches[find.active]?.item;
  const matchedCells = useMemo(
    () => new Set(find.matches.map((match) => match.item)),
    [find.matches],
  );

  const select = useCallback((row: number, column: number) => {
    setSelected({ row, column });
    setReveal({ row, column });
  }, []);

  useEffect(() => {
    if (activeCell !== undefined) {
      select(Math.floor(activeCell / columnCount), activeCell % columnCount);
    }
  }, [activeCell, columnCount, select]);

  const handleKeyDown = (event: KeyboardEvent) => {
    const isCopy =
      (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c";
    // Text dragged over with the mouse is left to the browser to copy.
    if (isCopy && selected && !window.getSelection()?.toString()) {
      event.preventDefault();
      // Rejected without clipboard permission or a secure context.
      navigator.clipboard
        ?.writeText(source.textAt(selected.row, selected.column))
        .catch(() => undefined);
      return;
    }
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const move = moves[event.key];
    if (!move || event.target !== event.currentTarget) return;
    event.preventDefault();
    const from = selected ?? { row: 0, column: 0 };
    const [down, right] = selected ? move : [0, 0];
    select(
      Math.min(rowCount - 1, Math.max(0, from.row + down)),
      Math.min(columnCount - 1, Math.max(0, from.column + right)),
    );
  };

  const virtualRows = rows.getVirtualItems();
  const virtualColumns = columns.getVirtualItems();
  const visibleMerges = useMemo(() => {
    if (!source.merges?.length || !virtualRows.length || !virtualColumns.length)
      return [];
    const top = virtualRows[0].index;
    const bottom = virtualRows[virtualRows.length - 1].index;
    const left = virtualColumns[0].index;
    const right = virtualColumns[virtualColumns.length - 1].index;
    return source.merges.filter(
      (merge) =>
        merge.top <= bottom &&
        merge.bottom >= top &&
        merge.left <= right &&
        merge.right >= left,
    );
  }, [source, virtualRows, virtualColumns]);

  const columnStarts = useMemo(() => {
    let at = 0;
    return widths.map((width) => {
      const start = at;
      at += width;
      return start;
    });
  }, [widths]);

  // Runs after layout: the cell bar a selection opens shortens the grid. The
  // sticky header and row numbers cover the leading edges of the scroll area.
  useLayoutEffect(() => {
    const grid = scrollRef.current;
    if (!reveal || !grid) return;
    const top = reveal.row * ROW_HEIGHT;
    const left = columnStarts[reveal.column];
    const right = rowNumberWidth + left + widths[reveal.column];
    grid.scrollTop = Math.min(
      top,
      Math.max(grid.scrollTop, top + 2 * ROW_HEIGHT - grid.clientHeight),
    );
    grid.scrollLeft = Math.min(
      left,
      Math.max(grid.scrollLeft, right - grid.clientWidth),
    );
    setReveal(null);
  }, [reveal, columnStarts, widths, rowNumberWidth]);

  const cell = (
    row: number,
    column: number,
    x: number,
    y: number,
    width: number,
    height: number,
  ) => {
    const text = source.textAt(row, column);
    return (
      <div
        key={`${row}:${column}`}
        id={`nonpdf-cell-${row}-${column}`}
        role="gridcell"
        aria-colindex={column + 2}
        aria-selected={selected?.row === row && selected.column === column}
        className="nonpdf-grid__cell"
        data-numeric={source.isNumeric(row, column) || undefined}
        data-match={matchedCells.has(row * columnCount + column) || undefined}
        data-selected={
          (selected?.row === row && selected.column === column) || undefined
        }
        title={text}
        style={{ width, height, transform: `translate(${x}px, ${y}px)` }}
        onClick={() => setSelected({ row, column })}
      >
        {text}
      </div>
    );
  };

  const selectedText = selected
    ? source.textAt(selected.row, selected.column)
    : "";
  const selectedFormula =
    selected && source.formulaAt?.(selected.row, selected.column);

  return (
    <div className="nonpdf-view">
      <ViewerToolbar>
        {controls}
        <FindBar find={find} />
      </ViewerToolbar>
      <div className="nonpdf-grid-info">{info}</div>
      {selected && (
        <div className="nonpdf-cellbar" data-testid="cell-bar">
          <span className="nonpdf-cellbar__ref">
            {source.columnLabel(selected.column)}
            {centerHeaders ? "" : " · "}
            {source.rowLabel(selected.row)}
          </span>
          <span className="nonpdf-cellbar__value">
            {selectedFormula ? `=${selectedFormula}` : selectedText}
          </span>
          <CopyTextButton text={selectedText} iconOnly />
        </div>
      )}
      <div
        ref={scrollRef}
        className="nonpdf-grid"
        role="grid"
        tabIndex={0}
        aria-label={t("viewer.nonPdf.fileContents", "File contents")}
        aria-rowcount={rowCount + 1}
        aria-colcount={columnCount + 1}
        aria-activedescendant={
          selected
            ? `nonpdf-cell-${selected.row}-${selected.column}`
            : undefined
        }
        onKeyDown={handleKeyDown}
      >
        <div
          role="row"
          aria-rowindex={1}
          className="nonpdf-grid__head"
          style={{
            height: ROW_HEIGHT,
            width: rowNumberWidth + columns.getTotalSize(),
          }}
        >
          <div className="nonpdf-grid__row-number" style={{ width: 0 }}>
            <div
              role="columnheader"
              className="nonpdf-grid__cell nonpdf-grid__corner"
              style={{ width: rowNumberWidth, height: ROW_HEIGHT }}
            >
              <VisuallyHidden>
                {t("viewer.nonPdf.rowNumber", "Row")}
              </VisuallyHidden>
            </div>
          </div>
          {virtualColumns.map((column) => {
            const sorted = sort?.column === column.index ? sort : null;
            const style = {
              width: column.size,
              height: ROW_HEIGHT,
              transform: `translateX(${rowNumberWidth + column.start}px)`,
            };
            const label = (
              <>
                <span className="nonpdf-grid__header-label">
                  {source.columnLabel(column.index)}
                </span>
                {headerIcon?.(column.index)}
              </>
            );
            return (
              <div
                key={column.key}
                role="columnheader"
                aria-colindex={column.index + 2}
                aria-sort={sorted ? sortDirection(sorted.ascending) : undefined}
              >
                {onHeaderClick ? (
                  <button
                    type="button"
                    className="nonpdf-grid__cell nonpdf-grid__header"
                    style={style}
                    title={source.columnLabel(column.index)}
                    onClick={() => onHeaderClick(column.index)}
                  >
                    {label}
                  </button>
                ) : (
                  <div
                    className="nonpdf-grid__cell nonpdf-grid__header"
                    data-centered={centerHeaders || undefined}
                    style={style}
                  >
                    {label}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div
          role="presentation"
          style={{
            position: "relative",
            height: rows.getTotalSize(),
            width: rowNumberWidth + columns.getTotalSize(),
          }}
        >
          {virtualRows.map((row) => (
            <div key={row.key} role="row" aria-rowindex={row.index + 2}>
              {virtualColumns.map((column) => {
                const merge = visibleMerges.find(
                  (m) =>
                    row.index >= m.top &&
                    row.index <= m.bottom &&
                    column.index >= m.left &&
                    column.index <= m.right,
                );
                if (!merge) {
                  return cell(
                    row.index,
                    column.index,
                    rowNumberWidth + column.start,
                    row.start,
                    column.size,
                    row.size,
                  );
                }
                // Drawn once, by the first of its cells on screen: its own top
                // left corner may be scrolled out of the rendered window.
                const isFirstVisible =
                  row.index === Math.max(merge.top, virtualRows[0].index) &&
                  column.index ===
                    Math.max(merge.left, virtualColumns[0].index);
                if (!isFirstVisible) return null;
                const right = columnStarts[merge.right] + widths[merge.right];
                return cell(
                  merge.top,
                  merge.left,
                  rowNumberWidth + columnStarts[merge.left],
                  merge.top * ROW_HEIGHT,
                  right - columnStarts[merge.left],
                  (merge.bottom - merge.top + 1) * ROW_HEIGHT,
                );
              })}
              <div
                role="rowheader"
                className="nonpdf-grid__row-number"
                style={{ width: 0, height: 0 }}
              >
                <div
                  className="nonpdf-grid__cell"
                  style={{
                    width: rowNumberWidth,
                    height: row.size,
                    transform: `translateY(${row.start}px)`,
                  }}
                >
                  {source.rowLabel(row.index)}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
