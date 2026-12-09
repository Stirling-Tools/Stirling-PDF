import { useEffect, useRef, useState } from "react";
import type React from "react";
import { useTranslation } from "react-i18next";
import type { ShapeObjectSnapshot } from "@editor/tools/pdfTextEditor/types";
import type { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";

interface ShapeHandleProps {
  shape: ShapeObjectSnapshot;
  pageHeight: number;
  /** Raw-PDF -> display (CropBox/rotation) transform. */
  transform: DisplayTransform;
  scale: number;
  selected: boolean;
  /** Selectable but not draggable, as a shape the editor cannot move is. */
  fixed?: boolean;
  onSelect: (extend: boolean) => void;
  /** Fires when a drag completes. dx/dy are raw PDF points. */
  onMove: (dx: number, dy: number) => void;
}

/** A hairline rule is a fraction of a pixel tall; this keeps it grabbable. */
const MIN_HIT_PX = 8;
/** Below this the press was a click, not a drag. */
const DRAG_THRESHOLD_PX = 3;

function shapeOutline(
  selected: boolean,
  hovered: boolean,
  dragging: boolean,
): string {
  if (selected) return "1px solid var(--c-primary)";
  if (hovered || dragging) return "1px dashed var(--c-border-strong)";
  return "none";
}

function shapeCursor(movable: boolean, dragging: boolean): string {
  if (!movable) return "pointer";
  if (dragging) return "grabbing";
  return "move";
}

/** Click-to-select, drag-to-move affordance for a vector shape. */
export function ShapeHandle({
  shape,
  pageHeight,
  transform,
  scale,
  selected,
  fixed = false,
  onSelect,
  onMove,
}: ShapeHandleProps) {
  const movable = shape.movable && !fixed;
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(
    null,
  );
  const originRef = useRef<{ x: number; y: number } | null>(null);
  // Detaches an in-flight drag's window listeners. A page re-read can unmount
  // the handle mid-drag, and a listener left behind would move a stale shape.
  const endDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => endDragRef.current?.(), []);

  const b = shape.bounds;
  const corners = [
    transform.apply(b.x, b.y),
    transform.apply(b.x + b.width, b.y),
    transform.apply(b.x, b.y + b.height),
    transform.apply(b.x + b.width, b.y + b.height),
  ];
  const minX = Math.min(...corners.map((c) => c.x));
  const maxX = Math.max(...corners.map((c) => c.x));
  const minY = Math.min(...corners.map((c) => c.y));
  const maxY = Math.max(...corners.map((c) => c.y));
  const rawWidth = (maxX - minX) * scale;
  const rawHeight = (maxY - minY) * scale;
  const width = Math.max(MIN_HIT_PX, rawWidth);
  const height = Math.max(MIN_HIT_PX, rawHeight);
  const left = minX * scale - (width - rawWidth) / 2;
  const top = (pageHeight - maxY) * scale - (height - rawHeight) / 2;

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    // One drag at a time: a second finger or pen must not restart it.
    if (endDragRef.current) return;
    // Ctrl/Cmd+Shift+drag is the marquee gesture - let it reach the stage.
    if ((e.ctrlKey || e.metaKey) && e.shiftKey) return;
    // Otherwise the stage's "press on empty space clears" handler would drop
    // the selection this press is about to make.
    e.stopPropagation();
    e.preventDefault();
    if (e.shiftKey) {
      onSelect(true);
      return;
    }
    if (!movable) {
      onSelect(false);
      return;
    }
    originRef.current = { x: e.clientX, y: e.clientY };
    setDragOffset({ x: 0, y: 0 });
    const pointerId = e.pointerId;
    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const origin = originRef.current;
      if (!origin) return;
      setDragOffset({ x: ev.clientX - origin.x, y: ev.clientY - origin.y });
    };
    const endDrag = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      endDragRef.current = null;
      originRef.current = null;
      setDragOffset(null);
    };
    const onPointerCancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) endDrag();
    };
    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const origin = originRef.current;
      endDrag();
      if (!origin) return;
      const cssDx = ev.clientX - origin.x;
      const cssDy = ev.clientY - origin.y;
      if (Math.hypot(cssDx, cssDy) < DRAG_THRESHOLD_PX) {
        onSelect(false);
        return;
      }
      const v = transform.invertVector(cssDx / scale, -cssDy / scale);
      onMove(v.x, v.y);
    };
    endDragRef.current = endDrag;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  }

  const dragging = dragOffset !== null;
  return (
    <div
      data-testid={`pdf-editor-shape-${shape.id}`}
      title={
        shape.movable
          ? undefined
          : t(
              "pdfTextEditor.shape.groupedTitle",
              "Part of a group in this PDF: it can be deleted but not moved.",
            )
      }
      onPointerDown={onPointerDown}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: "absolute",
        left,
        top,
        width,
        height,
        transform: dragOffset
          ? `translate(${dragOffset.x}px, ${dragOffset.y}px)`
          : undefined,
        outline: shapeOutline(selected, hovered, dragging),
        background:
          selected || dragging ? "var(--c-primary-subtle)" : "transparent",
        opacity: selected || dragging ? 0.6 : 1,
        cursor: shapeCursor(movable, dragging),
        pointerEvents: "auto",
      }}
    />
  );
}
