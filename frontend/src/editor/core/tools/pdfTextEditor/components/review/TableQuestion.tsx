import { Switch } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import {
  DATA_CELL,
  HEADER_SCOPES,
  type HeaderScope,
  type TaggedTableCell,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import type {
  TableAccessibilityControl,
  TaggedTableControl,
  UntaggedTableControl,
} from "@editor/tools/pdfTextEditor/hooks/useTableAccessibility";

/** The table the selected text is in: tag it as one, or set what its cells head. */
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

function UntaggedTable({ control }: { control: UntaggedTableControl }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="review-card__label">
        {t("pdfTextEditor.review.table.label", "Table")}
      </p>
      <p className="review-card__hint">
        {t(
          "pdfTextEditor.review.table.untagged",
          "This text is laid out as a table of {{rows}} rows and {{cols}} columns. Tag it as a table so screen readers read each cell with its headers.",
          { rows: control.rows, cols: control.cols },
        )}
      </p>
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
      <p className="review-card__label">
        {t("pdfTextEditor.review.table.size", "Table, {{rows}} by {{cols}}", {
          rows: table.rows,
          cols: table.cols,
        })}
      </p>
      <Switch
        size="xs"
        checked={headers.row}
        disabled={!onSetHeaders}
        onChange={(e) =>
          onSetHeaders?.({ ...headers, row: e.currentTarget.checked })
        }
        label={t(
          "pdfTextEditor.review.table.headerRow",
          "First row is headers",
        )}
        data-testid="pdf-editor-quick-tag-table-header-row"
      />
      <Switch
        size="xs"
        checked={headers.column}
        disabled={!onSetHeaders}
        onChange={(e) =>
          onSetHeaders?.({ ...headers, column: e.currentTarget.checked })
        }
        label={t(
          "pdfTextEditor.review.table.headerColumn",
          "First column is headers",
        )}
        data-testid="pdf-editor-quick-tag-table-header-column"
      />
      {cell && <SelectedCell cell={cell} onSet={onSetCell} />}
    </>
  );
}

/** The selected cell's tag: data, or a header of its column, row or both. */
function SelectedCell({
  cell,
  onSet,
}: {
  cell: TaggedTableCell;
  onSet: TaggedTableControl["onSetCell"];
}) {
  const { t } = useTranslation();
  const choices: { key: string; label: string; scope: HeaderScope | null }[] = [
    {
      key: "data",
      label: t("pdfTextEditor.review.table.data", "Data"),
      scope: null,
    },
    ...HEADER_SCOPES.map((scope) => ({
      key: scope,
      label: scopeName(t, scope),
      scope,
    })),
  ];
  const active = (scope: HeaderScope | null) =>
    scope === null
      ? cell.type === "TD"
      : cell.type === "TH" && cell.scope === scope;
  return (
    <>
      <p className="review-card__label">
        {t("pdfTextEditor.review.table.cell", "Selected cell")}
      </p>
      <div
        className="review-card__chips"
        data-testid="pdf-editor-quick-tag-table-cell"
      >
        {choices.map(({ key, label, scope }) => (
          <button
            key={key}
            type="button"
            className="review-chip"
            data-active={active(scope)}
            aria-pressed={active(scope)}
            disabled={!onSet}
            onClick={() =>
              onSet?.(scope === null ? DATA_CELL : { type: "TH", scope })
            }
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

function scopeName(t: TFunction, scope: HeaderScope): string {
  switch (scope) {
    case "Column":
      return t("pdfTextEditor.review.table.columnHeader", "Column header");
    case "Row":
      return t("pdfTextEditor.review.table.rowHeader", "Row header");
    case "Both":
      return t(
        "pdfTextEditor.review.table.bothHeader",
        "Row and column header",
      );
  }
}
