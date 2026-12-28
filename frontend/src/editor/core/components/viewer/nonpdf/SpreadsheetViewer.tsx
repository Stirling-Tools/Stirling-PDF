import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useGridStats } from "@editor/components/viewer/nonpdf/useGridStats";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import WorkbookWorker from "@editor/workers/workbookWorker?worker";
import type { WorkbookResponse } from "@editor/workers/workbookWorker";
import { formatFileSize } from "@editor/utils/fileUtils";
import { ConvertedPreview } from "@editor/components/viewer/nonpdf/ConvertedPreview";
import {
  DataGrid,
  type GridSource,
} from "@editor/components/viewer/nonpdf/DataGrid";
import { readFileAsArrayBuffer } from "@editor/components/viewer/nonpdf/readFileAsArrayBuffer";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerMessage,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";
import type { SheetData } from "@editor/components/viewer/nonpdf/workbook";

/** Off the main thread: a large workbook takes seconds to parse. */
async function readSheets(
  file: File,
  signal: AbortSignal,
): Promise<SheetData[]> {
  const bytes = await readFileAsArrayBuffer(file);
  signal.throwIfAborted();
  const worker = new WorkbookWorker();
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      worker.onmessage = ({ data }: MessageEvent<WorkbookResponse>) =>
        "error" in data ? reject(new Error(data.error)) : resolve(data.sheets);
      worker.onerror = (event) => reject(new Error(event.message));
      worker.postMessage(bytes, [bytes]);
    });
  } finally {
    worker.terminate();
  }
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

type Layout = "grid" | "pages";

export function SpreadsheetViewer({ file }: { file: File }) {
  const { t } = useTranslation();
  const content = useFileContent(file, readSheets);
  const [layout, setLayout] = useState<Layout>("grid");
  const [sheetIndex, setSheetIndex] = useState(0);
  const sheets = content.status === "ready" ? content.data : [];
  const sheet: SheetData | undefined = sheets[sheetIndex];

  const source = useMemo<GridSource | null>(
    () =>
      sheet && {
        rowCount: sheet.rowCount,
        columnCount: sheet.columnCount,
        textAt: (row, column) => sheet.rows[row]?.[column]?.text ?? "",
        isNumeric: (row, column) => !!sheet.rows[row]?.[column]?.numeric,
        formulaAt: (row, column) => sheet.rows[row]?.[column]?.formula,
        rowLabel: (row) => String(row + 1),
        columnLabel: columnName,
        columnWidth: (column) => sheet.columnWidths[column],
        merges: sheet.merges,
      },
    [sheet],
  );

  const info = useGridStats(
    sheet?.rowCount ?? 0,
    sheet?.columnCount ?? 0,
    file.size,
  );

  // Charts, images and cell colours only show in the laid-out pages.
  const layoutSwitch = (
    <SegmentedControl<Layout>
      size="xs"
      value={layout}
      onChange={setLayout}
      ariaLabel={t("viewer.nonPdf.layout", "Layout")}
      options={[
        { value: "grid", label: t("viewer.nonPdf.layoutGrid", "Grid") },
        { value: "pages", label: t("viewer.nonPdf.layoutPages", "Pages") },
      ]}
    />
  );

  if (layout === "pages") {
    return <ConvertedPreview file={file} controls={layoutSwitch} />;
  }
  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") {
    const locked =
      content.error instanceof Error && /password/i.test(content.error.message);
    return (
      <ViewerReadError
        detail={
          locked
            ? t(
                "viewer.nonPdf.passwordProtected",
                "It is password-protected. Remove the password in the app that made it, then open it again.",
              )
            : undefined
        }
      />
    );
  }

  return (
    <div className="nonpdf-view">
      {source && source.rowCount > 0 ? (
        <DataGrid
          key={sheetIndex}
          source={source}
          centerHeaders
          controls={layoutSwitch}
          info={info}
        />
      ) : (
        <>
          <ViewerToolbar info={formatFileSize(file.size)}>
            {layoutSwitch}
          </ViewerToolbar>
          <ViewerMessage
            icon="table"
            title={t("viewer.nonPdf.emptySheet", "This sheet has no cells")}
          />
        </>
      )}
      {sheets.length > 1 && (
        <div
          className="nonpdf-sheets"
          role="tablist"
          aria-label={t("viewer.nonPdf.sheets", "Sheets")}
        >
          {sheets.map(({ name }, index) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={index === sheetIndex}
              onClick={() => setSheetIndex(index)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
