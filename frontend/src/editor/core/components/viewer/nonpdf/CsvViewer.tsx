import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Badge, Center, Group, Paper, Stack, Text } from "@mantine/core";
import {
  type ColumnDef,
  constructSortFn,
  createColumnHelper,
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  type SortingState,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";

import { Icon } from "@editor/ui/Icon";
import { formatFileSize } from "@editor/utils/fileUtils";
import { NonPdfSearchBar } from "@editor/components/viewer/nonpdf/NonPdfSearchBar";
import {
  findCsvMatchColumn,
  findCsvMatches,
  highlightMatches,
  revealElementInContainer,
} from "@editor/components/viewer/nonpdf/viewerSearch";

// ─── CSV parser ───────────────────────────────────────────────────────────────

function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let inQuotes = false;
  let row: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Remove trailing empty row
  if (rows.length > 0 && rows[rows.length - 1].every((f) => f === "")) {
    rows.pop();
  }
  return rows;
}

/** Numeric-aware comparison: unlike alphanumeric chunking, this orders
 * decimals and negatives by value and falls back to natural text order. */
export function compareCsvValues(a: string, b: string): number {
  const numberA = Number(a);
  const numberB = Number(b);
  const numericA = a !== "" && !Number.isNaN(numberA);
  const numericB = b !== "" && !Number.isNaN(numberB);

  if (numericA && numericB) {
    if (numberA === numberB) return 0;
    return numberA < numberB ? -1 : 1;
  }
  if (numericA) return -1;
  if (numericB) return 1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

const sortFn_csvValue = constructSortFn({
  resolveDataValue: (value) => String(value ?? "").trim(),
  sort: compareCsvValues,
});

const CSV_TABLE_FEATURES = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    csvValue: sortFn_csvValue,
  },
});

type CsvRowData = {
  __index: number;
  cells: string[];
};

const ROW_HEIGHT_PX = 32;

// ─── CSV viewer ───────────────────────────────────────────────────────────────

interface CsvViewerProps {
  file: File;
  isTsv: boolean;
}

export function CsvViewer({ file, isTsv }: CsvViewerProps) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<string[][]>([]);
  const [loading, setLoading] = useState(true);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const [activeMatch, setActiveMatch] = useState(0);
  const [scrollRequest, setScrollRequest] = useState(0);
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const parentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const setParentNode = useCallback((node: HTMLDivElement | null) => {
    parentRef.current = node;
    setScrollContainer(node);
  }, []);

  useEffect(() => {
    setLoading(true);
    setSorting([]);
    setQuery("");
    setActiveMatch(0);
    if (parentRef.current) parentRef.current.scrollTop = 0;
    file.text().then((text) => {
      const delimiter = isTsv ? "\t" : ",";
      setRows(parseCsv(text, delimiter));
      setLoading(false);
    });
  }, [file, isTsv]);

  const headers = rows[0] ?? [];

  const tableData = useMemo<CsvRowData[]>(() => {
    return rows.slice(1).map((cells, i) => ({
      __index: i + 1,
      cells,
    }));
  }, [rows]);

  const columnWidths = useMemo(() => {
    return headers.map((header, colIdx) => {
      let maxLength = Math.max(1, header.length);
      for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
        const cell = rows[rowIndex]?.[colIdx] ?? "";
        if (cell.length > maxLength) maxLength = cell.length;
      }
      return Math.min(360, Math.max(96, maxLength * 7 + 24));
    });
  }, [headers, rows]);

  const columns = useMemo<
    ColumnDef<typeof CSV_TABLE_FEATURES, CsvRowData>[]
  >(() => {
    const helper = createColumnHelper<typeof CSV_TABLE_FEATURES, CsvRowData>();
    const cols: ColumnDef<typeof CSV_TABLE_FEATURES, CsvRowData>[] = [
      helper.display({
        id: "__index",
        header: "#",
        cell: (info) => info.row.original.__index,
        enableSorting: false,
      }),
    ];

    headers.forEach((h, colIdx) => {
      cols.push(
        helper.accessor((row: CsvRowData): unknown => row.cells[colIdx] ?? "", {
          id: `col_${colIdx}`,
          header: () =>
            h || t("viewer.nonPdf.columnDefault", { index: colIdx + 1 }),
          cell: (info) => String(info.getValue() ?? ""),
          enableSorting: true,
          sortFn: "csvValue",
        }),
      );
    });

    return cols;
  }, [headers, t]);

  const table = useTable({
    features: CSV_TABLE_FEATURES,
    data: tableData,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId: (row) => String(row.__index),
  });

  const sortedRows = table.getRowModel().rows;
  const rowVirtualizer = useVirtualizer({
    count: sortedRows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT_PX,
    overscan: 20,
  });

  const deferredQuery = useDeferredValue(query);
  const matchRows = useMemo(() => {
    if (!deferredQuery.trim()) return [];
    return findCsvMatches(
      sortedRows.map((row) => row.original.cells.slice(0, headers.length)),
      deferredQuery,
    );
  }, [sortedRows, headers.length, deferredQuery]);
  const activeRowIndex = matchRows[activeMatch];
  const activeColumnIndex = useMemo(() => {
    if (activeRowIndex === undefined) return -1;
    const row = sortedRows[activeRowIndex];
    if (!row) return -1;
    return findCsvMatchColumn(
      row.original.cells.slice(0, headers.length),
      deferredQuery,
    );
  }, [activeRowIndex, deferredQuery, headers.length, sortedRows]);

  const scrolledMatchRef = useRef("");
  const [layoutVersion, setLayoutVersion] = useState(0);

  useEffect(() => {
    if (!scrollContainer) return;
    const observer = new ResizeObserver(() => {
      setLayoutVersion((version) => version + 1);
    });
    observer.observe(scrollContainer);
    return () => observer.disconnect();
  }, [scrollContainer]);

  useEffect(() => {
    setActiveMatch(0);
    scrolledMatchRef.current = "";
  }, [deferredQuery, file]);

  useEffect(() => {
    if (activeRowIndex === undefined) return;
    const key = `${deferredQuery}:${activeMatch}:${activeRowIndex}:${scrollRequest}`;
    if (scrolledMatchRef.current === key) return;
    scrolledMatchRef.current = key;
    rowVirtualizer.scrollToIndex(activeRowIndex, { align: "center" });
  }, [
    activeMatch,
    activeRowIndex,
    deferredQuery,
    rowVirtualizer,
    scrollRequest,
  ]);

  const virtualRows = rowVirtualizer.getVirtualItems();
  const revealTriggerKey = `${deferredQuery}:${activeMatch}:${activeRowIndex ?? ""}:${activeColumnIndex}:${scrollRequest}:${layoutVersion}`;
  const lastRevealTriggerRef = useRef("");
  const pendingRevealRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastRevealTriggerRef.current === revealTriggerKey) return;
    lastRevealTriggerRef.current = revealTriggerKey;
    pendingRevealRef.current = revealTriggerKey;
  }, [revealTriggerKey]);

  useEffect(() => {
    if (!pendingRevealRef.current) return;
    if (activeRowIndex === undefined || activeColumnIndex < 0) {
      pendingRevealRef.current = null;
      return;
    }
    const container = parentRef.current;
    if (!container) return;
    const cell = container.querySelector<HTMLElement>(
      `tr[data-row-index="${activeRowIndex}"] td[data-column-index="${activeColumnIndex}"]`,
    );
    if (!cell) return;
    revealElementInContainer(container, cell, { horizontal: true });
    const mark = cell.querySelector<HTMLElement>("mark");
    if (mark) {
      const scrollHost = mark.closest<HTMLElement>("[data-csv-match-scroll]");
      if (scrollHost) {
        revealElementInContainer(scrollHost, mark, { horizontal: true });
      }
      revealElementInContainer(container, mark, { horizontal: true });
    }
    pendingRevealRef.current = null;
  }, [activeColumnIndex, activeRowIndex, revealTriggerKey, virtualRows]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        const input = searchInputRef.current;
        if (!input) return;
        event.preventDefault();
        input.focus();
        input.select();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const sortedColumn = sorting[0];
  const sortedColumnIndex = sortedColumn
    ? parseInt(sortedColumn.id.replace("col_", ""), 10)
    : null;

  const stepMatch = (delta: number) => {
    if (matchRows.length === 0) return;
    setActiveMatch(
      (current) => (current + delta + matchRows.length) % matchRows.length,
    );
    setScrollRequest((request) => request + 1);
  };

  if (loading) {
    return (
      <Center style={{ flex: 1 }}>
        <Text c="dimmed" size="sm">
          {t("viewer.nonPdf.loading")}
        </Text>
      </Center>
    );
  }

  if (rows.length === 0) {
    return (
      <Center style={{ flex: 1 }}>
        <Text c="dimmed" size="sm">
          {t("viewer.nonPdf.emptyFile")}
        </Text>
      </Center>
    );
  }

  return (
    <Stack gap={0} style={{ height: "100%", flex: 1, minHeight: 0 }}>
      {/* Stats bar */}
      <Paper
        radius={0}
        p="xs"
        style={{
          borderBottom: "1px solid var(--c-border)",
          backgroundColor: "var(--c-surface)",
          flexShrink: 0,
        }}
      >
        <Group gap="md" align="center">
          <Text size="xs" c="dimmed">
            {t("viewer.nonPdf.csvStats", {
              rows: tableData.length.toLocaleString(),
              columns: headers.length,
              size: formatFileSize(file.size),
            })}
          </Text>
          {sortedColumnIndex !== null && !isNaN(sortedColumnIndex) && (
            <Badge
              variant="light"
              color="teal"
              size="xs"
              style={{ cursor: "pointer" }}
              onClick={() => setSorting([])}
            >
              {t("viewer.nonPdf.sortedBy", {
                column:
                  headers[sortedColumnIndex] ||
                  t("viewer.nonPdf.columnDefault", {
                    index: sortedColumnIndex + 1,
                  }),
              })}{" "}
              {sortedColumn?.desc ? "\u2193" : "\u2191"} \u2715
            </Badge>
          )}
          <NonPdfSearchBar
            query={query}
            onQueryChange={setQuery}
            totalMatches={matchRows.length}
            activeMatch={activeMatch}
            onNext={() => stepMatch(1)}
            onPrevious={() => stepMatch(-1)}
            inputRef={searchInputRef}
          />
        </Group>
      </Paper>

      {/* TanStack Table with virtualized scrolling */}
      <div
        ref={setParentNode}
        style={{
          flex: 1,
          overflow: "auto",
          position: "relative",
          backgroundColor: "var(--c-bg)",
        }}
      >
        <table
          style={{
            width: "max-content",
            minWidth: "100%",
            tableLayout: "fixed",
            borderCollapse: "collapse",
            fontSize: "var(--mantine-font-size-xs)",
            whiteSpace: "nowrap",
          }}
        >
          <colgroup>
            <col style={{ width: 52 }} />
            {columnWidths.map((width, colIdx) => (
              <col key={colIdx} style={{ width }} />
            ))}
          </colgroup>
          <thead
            style={{
              position: "sticky",
              top: 0,
              zIndex: 1,
              backgroundColor: "var(--c-surface-raised)",
              boxShadow: "0 1px 0 var(--c-border)",
            }}
          >
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const isIndex = header.id === "__index";
                  const canSort = header.column.getCanSort();
                  const sortDir = header.column.getIsSorted();

                  return (
                    <th
                      key={header.id}
                      style={{
                        padding: "6px 10px",
                        textAlign: isIndex ? "center" : "left",
                        width: isIndex ? 52 : undefined,
                        cursor: canSort ? "pointer" : "default",
                        userSelect: "none",
                        fontWeight: 600,
                        color: isIndex
                          ? "var(--c-text-muted)"
                          : "var(--c-text)",
                        borderRight: "1px solid var(--c-border)",
                        backgroundColor: "var(--c-surface-raised)",
                      }}
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      <Group
                        gap={4}
                        align="center"
                        wrap="nowrap"
                        justify={isIndex ? "center" : "flex-start"}
                      >
                        <Text
                          size="xs"
                          fw={600}
                          truncate
                          style={{ maxWidth: 260 }}
                        >
                          {flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                        </Text>
                        {canSort && (
                          <Icon
                            name="list-sort-descending"
                            size="0.85rem"
                            style={{
                              opacity: sortDir ? 1 : 0.25,
                              color: sortDir
                                ? "var(--c-accent-fg, var(--c-primary))"
                                : undefined,
                              transform:
                                sortDir === "asc" ? "scaleY(-1)" : undefined,
                            }}
                          />
                        )}
                      </Group>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rowVirtualizer.getVirtualItems().length > 0 && (
              <tr>
                <td
                  colSpan={columns.length}
                  style={{
                    height: `${rowVirtualizer.getVirtualItems()[0]?.start ?? 0}px`,
                    padding: 0,
                    border: "none",
                  }}
                />
              </tr>
            )}
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const row = sortedRows[virtualRow.index];
              if (!row) return null;
              return (
                <tr
                  key={row.id}
                  data-row-index={virtualRow.index}
                  style={{
                    height: `${ROW_HEIGHT_PX}px`,
                    backgroundColor:
                      virtualRow.index % 2 === 1
                        ? "var(--c-hover)"
                        : "transparent",
                    borderBottom: "1px solid var(--c-border)",
                  }}
                >
                  {row.getAllCells().map((cell) => {
                    const isIndex = cell.column.id === "__index";
                    const columnIndex = isIndex
                      ? -1
                      : Number.parseInt(cell.column.id.slice(4), 10);
                    const cellValue = isIndex
                      ? String(cell.row.original.__index)
                      : String(cell.getValue() ?? "");
                    const isActiveMatchCell =
                      !isIndex &&
                      virtualRow.index === activeRowIndex &&
                      columnIndex === activeColumnIndex;
                    return (
                      <td
                        key={cell.id}
                        data-column-index={columnIndex}
                        style={{
                          padding: "4px 10px",
                          textAlign: isIndex ? "center" : "left",
                          color: isIndex
                            ? "var(--c-text-muted)"
                            : "var(--c-text)",
                          borderRight: "1px solid var(--c-border)",
                          maxWidth: 360,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        <Text
                          size="xs"
                          truncate={!isActiveMatchCell}
                          title={cellValue}
                          data-csv-match-scroll={
                            isActiveMatchCell ? "true" : undefined
                          }
                          style={
                            isActiveMatchCell
                              ? {
                                  display: "block",
                                  overflowX: "auto",
                                  overflowY: "hidden",
                                  whiteSpace: "nowrap",
                                  scrollbarWidth: "none",
                                }
                              : undefined
                          }
                        >
                          {isIndex
                            ? cellValue
                            : highlightMatches(cellValue, deferredQuery)}
                        </Text>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {rowVirtualizer.getVirtualItems().length > 0 && (
              <tr>
                <td
                  colSpan={columns.length}
                  style={{
                    height: `${
                      rowVirtualizer.getTotalSize() -
                      (rowVirtualizer.getVirtualItems()[
                        rowVirtualizer.getVirtualItems().length - 1
                      ]?.end ?? 0)
                    }px`,
                    padding: 0,
                    border: "none",
                  }}
                />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Stack>
  );
}
