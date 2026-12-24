import { useEffect, useId, useRef, useState } from "react";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { Text, VisuallyHidden } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Dropdown } from "@editor/ui/Dropdown";
import { Icon } from "@editor/ui/Icon";
import { Spinner } from "@editor/ui/Spinner";
import type {
  ReadingOrderControl,
  ReadingOrderPage,
  ReadingOrderRow,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";
import { canMoveUnit } from "@editor/tools/pdfTextEditor/model/readingOrder";
import "@editor/tools/pdfTextEditor/components/review/ReadingOrderView.css";

/**
 * The order a screen reader reads the document's tagged content in, page by
 * page, one row per unit: drag a row, or move it with its arrows, to change
 * it, or have a page's layout decide it. `control` is null while the
 * document is not ready, as during a save.
 */
export function ReadingOrderView({
  control,
  onBack,
}: {
  control: ReadingOrderControl | null;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [moved, setMoved] = useState("");
  const move = (page: ReadingOrderPage, from: number, to: number) => {
    control?.move(page.pageIndex, from, to);
    setMoved(
      t(
        "pdfTextEditor.review.readingOrder.moved",
        "Moved to {{position}} of {{count}}",
        { position: to + 1, count: page.rows?.length ?? 0 },
      ),
    );
  };

  return (
    <div className="reading-order" data-testid="pdf-editor-reading-order">
      <div className="reading-order__header">
        <ActionIcon
          variant="quiet"
          size="sm"
          onClick={onBack}
          aria-label={t("back", "Back")}
          data-testid="pdf-editor-reading-order-back"
        >
          <Icon name="arrow-left" size={16} />
        </ActionIcon>
        <h3 className="reading-order__title">
          {t("pdfTextEditor.review.readingOrder.title", "Reading order")}
        </h3>
        {control && (
          <ViewMenu busy={control.busy} onOrderAll={control.orderAllByLayout} />
        )}
      </div>
      {control ? (
        <ul className="reading-order__pages">
          {control.pages.map((page) => (
            <PageGroup
              key={page.pageIndex}
              page={page}
              selectedKey={control.selectedKey}
              busy={control.busy}
              onToggle={() => control.toggle(page.pageIndex)}
              onOrderByLayout={() => control.orderByLayout(page.pageIndex)}
              onMove={(from, to) => move(page, from, to)}
              onSelect={(row) => control.select(page.pageIndex, row)}
            />
          ))}
        </ul>
      ) : (
        <Spinner size="sm" />
      )}
      <VisuallyHidden aria-live="polite">{moved}</VisuallyHidden>
    </div>
  );
}

function ViewMenu({
  busy,
  onOrderAll,
}: {
  busy: boolean;
  onOrderAll: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dropdown.Root>
      <Dropdown.Trigger>
        <ActionIcon
          variant="quiet"
          size="sm"
          aria-label={t(
            "pdfTextEditor.review.readingOrder.actions",
            "Reading order actions",
          )}
          data-testid="pdf-editor-reading-order-menu"
        >
          <Icon name="ellipsis" size={16} />
        </ActionIcon>
      </Dropdown.Trigger>
      <Dropdown.Menu>
        <Dropdown.Item
          leading={<Icon name="columns-2" size={16} />}
          disabled={busy}
          onSelect={onOrderAll}
        >
          {t(
            "pdfTextEditor.review.readingOrder.allByLayout",
            "Order all pages by layout",
          )}
        </Dropdown.Item>
      </Dropdown.Menu>
    </Dropdown.Root>
  );
}

interface PageGroupProps {
  page: ReadingOrderPage;
  selectedKey: string | null;
  busy: boolean;
  onToggle: () => void;
  onOrderByLayout: () => void;
  onMove: (from: number, to: number) => void;
  onSelect: (row: ReadingOrderRow) => void;
}

function PageGroup({
  page,
  selectedKey,
  busy,
  onToggle,
  onOrderByLayout,
  onMove,
  onSelect,
}: PageGroupProps) {
  const { t } = useTranslation();
  const bodyId = useId();
  const ref = useRef<HTMLLIElement>(null);
  const label = t("pdfTextEditor.review.readingOrder.page", "Page {{page}}", {
    page: page.pageIndex + 1,
  });
  const layoutLabel = t(
    "pdfTextEditor.review.readingOrder.pageByLayout",
    "Order page by layout",
  );
  // Follows the page the review moves to; jsdom has no scrollIntoView.
  useEffect(() => {
    if (page.open) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [page.open]);

  return (
    <li
      ref={ref}
      className="reading-order__page"
      data-testid="pdf-editor-reading-order-page"
    >
      <div className="reading-order__page-header">
        <button
          type="button"
          className="reading-order__page-toggle"
          onClick={onToggle}
          aria-expanded={page.open}
          aria-controls={bodyId}
        >
          <Icon
            name="chevron-right"
            size={14}
            className="reading-order__chevron"
          />
          {label}
        </button>
        <Tooltip content={layoutLabel} position="left">
          <ActionIcon
            className="reading-order__layout"
            variant="quiet"
            size="sm"
            disabled={busy || !page.canOrderByLayout}
            onClick={onOrderByLayout}
            aria-label={layoutLabel}
            data-testid="pdf-editor-reading-order-layout"
          >
            <Icon name="columns-2" size={14} />
          </ActionIcon>
        </Tooltip>
      </div>
      {page.open && (
        <div id={bodyId}>
          <PageRows
            rows={page.rows}
            selectedKey={selectedKey}
            busy={busy}
            onMove={onMove}
            onSelect={onSelect}
          />
        </div>
      )}
    </li>
  );
}

function PageRows({
  rows,
  selectedKey,
  busy,
  onMove,
  onSelect,
}: {
  rows: readonly ReadingOrderRow[] | null;
  selectedKey: string | null;
  busy: boolean;
  onMove: (from: number, to: number) => void;
  onSelect: (row: ReadingOrderRow) => void;
}) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const [dragged, setDragged] = useState<number | null>(null);
  if (!rows) return <Spinner size="sm" />;
  if (rows.length === 0) {
    return (
      <Text
        size="xs"
        c="dimmed"
        className="reading-order__none"
        data-testid="pdf-editor-reading-order-none"
      >
        {t(
          "pdfTextEditor.review.readingOrder.none",
          "Nothing on this page is tagged yet",
        )}
      </Text>
    );
  }
  const canMove = (from: number, to: number) =>
    !busy && canMoveUnit(rows, from, to);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    if (over) onMove(Number(active.id), Number(over.id));
  };
  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) => setDragged(Number(active.id))}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragged(null)}
    >
      <ol className="reading-order__list">
        {rows.map((row, index) => (
          <Row
            key={row.key}
            row={row}
            index={index}
            canMove={(to) => canMove(index, to)}
            canLand={dragged !== null && canMove(dragged, index)}
            selected={row.key === selectedKey}
            dragged={dragged}
            onMove={onMove}
            onSelect={() => onSelect(row)}
          />
        ))}
      </ol>
    </DndContext>
  );
}

function Row({
  row,
  index,
  canMove,
  canLand,
  selected,
  dragged,
  onMove,
  onSelect,
}: {
  row: ReadingOrderRow;
  index: number;
  /** Whether the row can move to `to` (see canMoveUnit). */
  canMove: (to: number) => boolean;
  /** Whether the row being dragged can be dropped on this one. */
  canLand: boolean;
  selected: boolean;
  dragged: number | null;
  onMove: (from: number, to: number) => void;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const id = String(index);
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id,
    disabled: !canLand,
  });
  // A move to anywhere passes a neighbour.
  const movable = canMove(index - 1) || canMove(index + 1);
  // Only the pointer listeners: the arrows are the keyboard's way to move a row.
  const { setNodeRef: setHandleRef, listeners } = useDraggable({
    id,
    disabled: !movable,
  });
  const lands = isOver ? landing(dragged, index) : undefined;
  const name = { position: index + 1, text: rowName(t, row) };
  return (
    <li
      ref={setDropRef}
      className="reading-order__row"
      data-selected={selected || undefined}
      data-lands={lands}
      data-dragged={dragged === index || undefined}
      data-testid="pdf-editor-reading-order-row"
    >
      <span
        ref={setHandleRef}
        className="reading-order__handle"
        data-movable={movable || undefined}
        aria-hidden
        {...listeners}
      >
        <Icon name="grip-vertical" size={14} />
      </span>
      <span className="reading-order__number">{index + 1}</span>
      <button
        type="button"
        className="reading-order__entry"
        disabled={!row.target}
        onClick={onSelect}
        aria-current={selected || undefined}
      >
        <span className={`reading-order__text ${privateContentClassName}`}>
          {row.text || placeholder(t, row)}
        </span>
      </button>
      <ActionIcon
        className="reading-order__move"
        variant="quiet"
        size="sm"
        disabled={!canMove(index - 1)}
        onClick={() => onMove(index, index - 1)}
        aria-label={t("pdfTextEditor.review.readingOrder.earlier", {
          defaultValue: "Move row {{position}} earlier: {{text}}",
          ...name,
        })}
        data-testid="pdf-editor-reading-order-earlier"
      >
        <Icon name="chevron-up" size={14} />
      </ActionIcon>
      <ActionIcon
        className="reading-order__move"
        variant="quiet"
        size="sm"
        disabled={!canMove(index + 1)}
        onClick={() => onMove(index, index + 1)}
        aria-label={t("pdfTextEditor.review.readingOrder.later", {
          defaultValue: "Move row {{position}} later: {{text}}",
          ...name,
        })}
        data-testid="pdf-editor-reading-order-later"
      >
        <Icon name="chevron-down" size={14} />
      </ActionIcon>
    </li>
  );
}

/** Which side of row `index` the dragged row lands on, as ReadingOrderControl.move puts it. */
function landing(
  dragged: number | null,
  index: number,
): "before" | "after" | undefined {
  if (dragged === null || dragged === index) return undefined;
  return dragged < index ? "after" : "before";
}

/** The row as its move buttons name it: the start of its text, or what it shows instead. */
function rowName(t: TFunction, row: ReadingOrderRow): string {
  const text = row.text || placeholder(t, row);
  if (text.length <= NAME_LENGTH) return text;
  return `${text.slice(0, NAME_LENGTH).trimEnd()}...`;
}

const NAME_LENGTH = 40;

function placeholder(t: TFunction, row: ReadingOrderRow): string {
  switch (row.target?.kind) {
    case "image":
      return t("pdfTextEditor.review.readingOrder.image", "Image");
    case "graphic":
      return t("pdfTextEditor.review.readingOrder.graphic", "Graphic");
    case "formField":
      return t("pdfTextEditor.review.readingOrder.formField", "Form field");
    default:
      return t("pdfTextEditor.review.readingOrder.noText", "No text");
  }
}
