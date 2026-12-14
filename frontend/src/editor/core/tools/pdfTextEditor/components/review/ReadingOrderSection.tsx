import { useState } from "react";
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
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { typeName } from "@editor/tools/pdfTextEditor/components/inspector/TextAccessibilitySection";
import type {
  ReadingOrderControl,
  ReadingOrderRow,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";
import "@editor/tools/pdfTextEditor/components/review/ReadingOrderSection.css";

/**
 * The order a screen reader reads the page's tagged content in, one row per
 * unit: drag a row, or move it with its arrows, to change it, or have the
 * page's layout decide it.
 */
export function ReadingOrderSection({
  control,
}: {
  control: ReadingOrderControl;
}) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const [dragged, setDragged] = useState<number | null>(null);
  const [moved, setMoved] = useState("");
  const { rows } = control;

  const move = (from: number, to: number) => {
    control.move(from, to);
    setMoved(
      t(
        "pdfTextEditor.review.readingOrder.moved",
        "Moved to {{position}} of {{count}}",
        {
          position: to + 1,
          count: rows.length,
        },
      ),
    );
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    if (over) move(Number(active.id), Number(over.id));
  };

  return (
    <div className="reading-order" data-testid="pdf-editor-reading-order">
      <Button
        size="sm"
        variant="secondary"
        disabled={!control.canOrderByLayout}
        onClick={control.orderByLayout}
        leftSection={<Icon name="columns-2" size={16} />}
        data-testid="pdf-editor-reading-order-layout"
      >
        {t("pdfTextEditor.review.readingOrder.byLayout", "Order by layout")}
      </Button>
      <RowList
        rows={rows}
        selectedKey={control.selectedKey}
        sensors={sensors}
        dragged={dragged}
        onDragging={setDragged}
        onDragEnd={onDragEnd}
        onMove={move}
        onSelect={control.select}
      />
      <VisuallyHidden aria-live="polite">{moved}</VisuallyHidden>
    </div>
  );
}

interface RowListProps {
  rows: readonly ReadingOrderRow[];
  selectedKey: string | null;
  sensors: ReturnType<typeof useSensors>;
  dragged: number | null;
  onDragging: (index: number | null) => void;
  onDragEnd: (event: DragEndEvent) => void;
  onMove: (from: number, to: number) => void;
  onSelect: (row: ReadingOrderRow) => void;
}

function RowList({
  rows,
  selectedKey,
  sensors,
  dragged,
  onDragging,
  onDragEnd,
  onMove,
  onSelect,
}: RowListProps) {
  const { t } = useTranslation();
  if (rows.length === 0) {
    return (
      <Text size="xs" c="dimmed" data-testid="pdf-editor-reading-order-none">
        {t(
          "pdfTextEditor.review.readingOrder.none",
          "Nothing on this page is tagged yet",
        )}
      </Text>
    );
  }
  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) => onDragging(Number(active.id))}
      onDragEnd={onDragEnd}
      onDragCancel={() => onDragging(null)}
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
