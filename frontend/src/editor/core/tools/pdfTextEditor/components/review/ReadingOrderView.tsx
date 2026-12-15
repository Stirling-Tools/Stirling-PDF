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
import { typeName } from "@editor/tools/pdfTextEditor/components/inspector/TextAccessibilitySection";
import type {
  ReadingOrderControl,
  ReadingOrderPage,
  ReadingOrderRow,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";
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
        {control && <ViewMenu onOrderAll={control.orderAllByLayout} />}
      </div>
      {control ? (
        <ul className="reading-order__pages">
          {control.pages.map((page) => (
            <PageGroup
              key={page.pageIndex}
              page={page}
              selectedKey={control.selectedKey}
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

function ViewMenu({ onOrderAll }: { onOrderAll: () => void }) {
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
  onToggle: () => void;
  onOrderByLayout: () => void;
  onMove: (from: number, to: number) => void;
  onSelect: (row: ReadingOrderRow) => void;
}

function PageGroup({
  page,
  selectedKey,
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
    "Order page {{page}} by layout",
    { page: page.pageIndex + 1 },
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
        {page.canOrderByLayout && (
          <Tooltip content={layoutLabel} position="left">
            <ActionIcon
              variant="quiet"
              size="sm"
              onClick={onOrderByLayout}
              aria-label={layoutLabel}
              data-testid="pdf-editor-reading-order-layout"
            >
              <Icon name="columns-2" size={14} />
            </ActionIcon>
          </Tooltip>
        )}
      </div>
      {page.open && (
        <div id={bodyId}>
          <PageRows
            rows={page.rows}
            selectedKey={selectedKey}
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
  onMove,
  onSelect,
}: {
  rows: readonly ReadingOrderRow[] | null;
  selectedKey: string | null;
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
            count={rows.length}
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
  count,
  selected,
  dragged,
  onMove,
  onSelect,
}: {
  row: ReadingOrderRow;
  index: number;
  count: number;
  selected: boolean;
  dragged: number | null;
  onMove: (from: number, to: number) => void;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const id = String(index);
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id });
  // Only the pointer listeners: the arrows are the keyboard's way to move a row.
  const { setNodeRef: setHandleRef, listeners } = useDraggable({
    id,
    disabled: !row.movable,
  });
  const lands = isOver ? landing(dragged, index) : undefined;
  const label = unitLabel(t, row);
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
        data-movable={row.movable || undefined}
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
        <span className="reading-order__type">{label}</span>
        <span className={`reading-order__text ${privateContentClassName}`}>
          {row.text || placeholder(t, row)}
        </span>
      </button>
      <ActionIcon
        className="reading-order__move"
        variant="quiet"
        size="sm"
        disabled={!row.movable || index === 0}
        onClick={() => onMove(index, index - 1)}
        aria-label={t("pdfTextEditor.review.readingOrder.earlier", {
          defaultValue: "Read {{label}} earlier",
          label,
        })}
        data-testid="pdf-editor-reading-order-earlier"
      >
        <Icon name="chevron-up" size={14} />
      </ActionIcon>
      <ActionIcon
        className="reading-order__move"
        variant="quiet"
        size="sm"
        disabled={!row.movable || index === count - 1}
        onClick={() => onMove(index, index + 1)}
        aria-label={t("pdfTextEditor.review.readingOrder.later", {
          defaultValue: "Read {{label}} later",
          label,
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

/** As the review's tag badges name it: paragraphs and headings by their tag, the rest in words. */
export function unitLabel(t: TFunction, row: ReadingOrderRow): string {
  const { type } = row;
  if (type === "P" || /^H[1-6]$/.test(type ?? "")) return type!;
  return type ? typeName(t, type) : row.role;
}

function placeholder(t: TFunction, row: ReadingOrderRow): string {
  switch (row.target?.kind) {
    case "image":
      return t("pdfTextEditor.review.readingOrder.image", "Image");
    case "graphic":
      return t("pdfTextEditor.review.readingOrder.graphic", "Graphic");
    default:
      return t("pdfTextEditor.review.readingOrder.noText", "No text");
  }
}
