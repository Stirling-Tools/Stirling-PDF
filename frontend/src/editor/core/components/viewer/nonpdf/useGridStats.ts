import { useTranslation } from "react-i18next";
import { formatFileSize } from "@editor/utils/fileUtils";

/** The toolbar summary of a table: its rows, its columns and the file's size. */
export function useGridStats(
  rowCount: number,
  columnCount: number,
  fileSize: number,
): string {
  const { t } = useTranslation();
  const rows = t("viewer.nonPdf.rowCount", {
    count: rowCount,
    defaultValue_one: "{{count, number}} row",
    defaultValue_other: "{{count, number}} rows",
  });
  const columns = t("viewer.nonPdf.columnCount", {
    count: columnCount,
    defaultValue_one: "{{count, number}} column",
    defaultValue_other: "{{count, number}} columns",
  });
  return `${rows} · ${columns} · ${formatFileSize(fileSize)}`;
}
