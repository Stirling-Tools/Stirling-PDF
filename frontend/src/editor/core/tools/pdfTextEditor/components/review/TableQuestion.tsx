import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Checkbox } from "@editor/ui/Checkbox";
import { Icon } from "@editor/ui/Icon";
import {
  DATA_CELL,
  type CellTag,
  type TaggedTableCell,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import type {
  TableAccessibilityControl,
  TaggedTableControl,
  UntaggedTableControl,
} from "@editor/tools/pdfTextEditor/hooks/useTableAccessibility";

/** The table the selected text is in: tag it as one, or set its headers and the selected cell's tag. */
export function TableQuestion({
  control,
}: {
  control: TableAccessibilityControl;
}) {
  return control.kind === "untagged" ? (
    <UntaggedTable control={control} />
  ) : (
    <TaggedTable control={control} />
  );
}

function TableTitle({ rows, cols }: { rows: number; cols: number }) {
  const { t } = useTranslation();
  return (
    <p className="review-card__label">
      {t("pdfTextEditor.review.table.title", "Table ({{rows}}x{{cols}})", {
        rows,
        cols,
      })}
    </p>
  );
}

function UntaggedTable({ control }: { control: UntaggedTableControl }) {
  const { t } = useTranslation();
  return (
    <>
      <TableTitle rows={control.rows} cols={control.cols} />
      <div className="review-card__row">
        <Button
          size="sm"
          variant="primary"
          leftSection={<Icon name="table" size={16} />}
          onClick={control.onTag}
          data-testid="pdf-editor-quick-tag-table"
        >
          {t("pdfTextEditor.review.table.tag", "Tag as table")}
        </Button>
      </div>
    </>
  );
}

function TaggedTable({ control }: { control: TaggedTableControl }) {
  const { t } = useTranslation();
  const { table, headers, onSetCell, onSetHeaders } = control;
  const cell = table.cell === null ? null : table.cells[table.cell];
  return (
    <>
      <TableTitle rows={table.rows} cols={table.cols} />
      <Checkbox
        label={t("pdfTextEditor.review.table.headerRow", "Header row")}
        checked={headers.row}
        disabled={!onSetHeaders}
        onChange={(e) =>
          onSetHeaders?.({ ...headers, row: e.currentTarget.checked })
        }
        data-testid="pdf-editor-quick-tag-table-header-row"
      />
      <Checkbox
        label={t("pdfTextEditor.review.table.headerColumn", "Header column")}
        checked={headers.column}
        disabled={!onSetHeaders}
        onChange={(e) =>
          onSetHeaders?.({ ...headers, column: e.currentTarget.checked })
        }
        data-testid="pdf-editor-quick-tag-table-header-column"
      />
      <CellFields cell={cell} onSet={onSetCell} />
    </>
  );
}

/**
 * The selected cell's type: data, or a header and which cells it labels.
 * A header the file gives no scope is offered as plain "Header" only while
 * it is one, so it can be kept but not chosen.
 */
function CellFields({
  cell,
  onSet,
}: {
  cell: TaggedTableCell | null;
  onSet: TaggedTableControl["onSetCell"];
}) {
  const { t } = useTranslation();
  if (!cell) return null;
  const choices: { value: string; label: string; tag: CellTag }[] = [
    {
      value: "TD",
      label: t("pdfTextEditor.review.table.dataCell", "Data"),
      tag: DATA_CELL,
    },
    {
      value: "Column",
      label: t("pdfTextEditor.review.table.columnHeader", "Column header"),
      tag: { type: "TH", scope: "Column" },
    },
    {
      value: "Row",
      label: t("pdfTextEditor.review.table.rowHeader", "Row header"),
      tag: { type: "TH", scope: "Row" },
    },
    {
      value: "Both",
      label: t(
        "pdfTextEditor.review.table.bothHeader",
        "Row and column header",
      ),
      tag: { type: "TH", scope: "Both" },
    },
  ];
  const unscoped = cell.type === "TH" && cell.scope === null;
  if (unscoped) {
    choices.push({
      value: "TH",
      label: t("pdfTextEditor.review.table.header", "Header"),
      tag: { type: "TH", scope: null },
    });
  }
  const value = cell.type === "TD" ? "TD" : (cell.scope ?? "TH");
  return (
    <>
      <p className="review-card__label">
        {t("pdfTextEditor.review.table.cellType", "Cell type")}
      </p>
      <div className="review-card__chips">
        {choices.map((choice) => (
          <button
            key={choice.value}
            type="button"
            className="review-chip"
            data-active={choice.value === value}
            aria-pressed={choice.value === value}
            disabled={!onSet}
            onClick={() => onSet?.(choice.tag)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </>
  );
}
