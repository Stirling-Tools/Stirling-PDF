import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useGridStats } from "@editor/components/viewer/nonpdf/useGridStats";
import { BarButton } from "@editor/components/viewer/ViewerBarControls";
import { Icon } from "@editor/ui/Icon";
import {
  compareCells,
  detectDelimiter,
  parseCsv,
  toNumber,
  usesDecimalComma,
} from "@editor/components/viewer/nonpdf/csv";
import {
  DataGrid,
  type GridSource,
} from "@editor/components/viewer/nonpdf/DataGrid";
import { readTextFile } from "@editor/components/viewer/nonpdf/readTextFile";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerMessage,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";

interface CsvViewerProps {
  file: File;
  /** Skips delimiter detection: a .tsv is tab-separated whatever it contains. */
  isTsv: boolean;
}

interface Sort {
  column: number;
  ascending: boolean;
}

export function CsvViewer({ file, isTsv }: CsvViewerProps) {
  const { t } = useTranslation();
  const content = useFileContent(file, readTextFile);
  const text = content.status === "ready" ? content.data : null;
  const rows = useMemo(
    () =>
      text === null
        ? null
        : parseCsv(text, isTsv ? "\t" : detectDelimiter(text)),
    [text, isTsv],
  );

  if (content.status === "error") return <ViewerReadError />;
  if (rows === null) return <ViewerLoading />;
  if (rows.length === 0) {
    return <ViewerMessage title={t("viewer.nonPdf.emptyFile", "Empty file")} />;
  }
  return <CsvTable rows={rows} fileSize={file.size} />;
}

function CsvTable({ rows, fileSize }: { rows: string[][]; fileSize: number }) {
  const { t } = useTranslation();
  const [hasHeader, setHasHeader] = useState(true);
  const [sort, setSort] = useState<Sort | null>(null);

  const columnCount = useMemo(
    () => rows.reduce((widest, row) => Math.max(widest, row.length), 0),
    [rows],
  );

  const decimalCommas = useMemo(
    () =>
      Array.from({ length: columnCount }, (_, column) =>
        usesDecimalComma(rows.map((row) => row[column] ?? "")),
      ),
    [rows, columnCount],
  );

  const source = useMemo<GridSource>(() => {
    const first = hasHeader ? 1 : 0;
    const order = Array.from(
      { length: rows.length - first },
      (_, index) => index + first,
    );
    if (sort) {
      order.sort((a, b) =>
        compareCells(
          rows[a][sort.column] ?? "",
          rows[b][sort.column] ?? "",
          sort.ascending,
          decimalCommas[sort.column],
        ),
      );
    }
    const textAt = (row: number, column: number) =>
      rows[order[row]][column] ?? "";
    return {
      rowCount: order.length,
      columnCount,
      textAt,
      isNumeric: (row, column) =>
        toNumber(textAt(row, column), decimalCommas[column]) !== null,
      // The record's place in the file, so it still identifies it once sorted.
      rowLabel: (row) => String((order[row] ?? 0) + 1 - first),
      columnLabel: (column) =>
        (hasHeader && rows[0][column]) ||
        t("viewer.nonPdf.columnDefault", "Column {{index}}", {
          index: column + 1,
        }),
    };
  }, [rows, columnCount, decimalCommas, hasHeader, sort, t]);

  const info = useGridStats(source.rowCount, columnCount, fileSize);

  const cycleSort = (column: number) =>
    setSort((current) => {
      if (current?.column !== column) return { column, ascending: true };
      return current.ascending ? { column, ascending: false } : null;
    });

  return (
    <DataGrid
      source={source}
      info={info}
      controls={
        <BarButton
          icon="table"
          label={t("viewer.nonPdf.headerRow", "Header row")}
          hint={t("viewer.nonPdf.headerRowHint", "First row is a header")}
          active={hasHeader}
          onClick={() => setHasHeader((on) => !on)}
        />
      }
      sort={sort}
      onHeaderClick={cycleSort}
      headerIcon={(column) =>
        sort?.column === column ? (
          <Icon
            name={sort.ascending ? "arrow-up" : "arrow-down"}
            size="0.75rem"
          />
        ) : (
          <Icon
            name="arrow-up-down"
            size="0.75rem"
            className="nonpdf-grid__sort-hint"
          />
        )
      }
    />
  );
}
