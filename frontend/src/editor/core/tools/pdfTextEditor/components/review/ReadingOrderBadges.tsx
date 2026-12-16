import { useMemo } from "react";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import {
  readingOrderRows,
  type UnitTarget,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";
import { useReviewMode } from "@editor/tools/pdfTextEditor/store/reviewMode";
import { useReviewPanelSlot } from "@editor/tools/pdfTextEditor/store/reviewPanelSlot";
import type { PageRect, PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import { visibleImageBounds } from "@editor/tools/pdfTextEditor/util/imageClip";
import "@editor/tools/pdfTextEditor/components/review/ReadingOrderBadges.css";

interface Props {
  document: EditorDocument;
  page: PageSnapshot;
  transform: DisplayTransform;
  scale: number;
}

/**
 * Numbers the page's reading order in the gutter left of what first shows
 * each unit, while the review panel shows the order. The caller's box must be
 * positioned.
 */
export function ReadingOrderBadges({
  document,
  page,
  transform,
  scale,
}: Props) {
  const { reviewing, editingReadingOrder } = useReviewMode();
  const slot = useReviewPanelSlot();
  const listed = reviewing && editingReadingOrder && slot !== null;
  const badges = useMemo(() => {
    const units = listed ? document.readingOrder(page.pageIndex) : null;
    return readingOrderRows(units ?? [], page).flatMap(
      ({ key, target }, index) => {
        const rect = target && targetBounds(page, target);
        return rect ? [{ key, position: index + 1, rect }] : [];
      },
    );
  }, [document, page, listed]);

  return badges.map(({ key, position, rect }) => {
    const { x, y } = topLeft(rect, transform);
    return (
      <span
        key={key}
        className="pdf-editor-reading-order-badge"
        data-testid="pdf-editor-reading-order-badge"
        aria-hidden
        style={{ left: x * scale, top: (page.height - y) * scale }}
      >
        {position}
      </span>
    );
  });
}

function targetBounds(page: PageSnapshot, target: UnitTarget): PageRect | null {
  switch (target.kind) {
    case "text":
      return page.runs.find((run) => run.id === target.id)?.bounds ?? null;
    case "image": {
      const image = page.images.find((each) => each.id === target.id);
      return image ? visibleImageBounds(image) : null;
    }
    case "graphic":
      return (
        page.shapes.find((shape) => shape.id === target.id)?.bounds ?? null
      );
    case "formField":
      return (
        page.annotations?.find((box) => box.id === target.id)?.rect ?? null
      );
  }
}

/** The rect's top-left corner as the page shows it, in display points (y-up). */
function topLeft(
  rect: PageRect,
  transform: DisplayTransform,
): { x: number; y: number } {
  const corners = [
    transform.apply(rect.x, rect.y),
    transform.apply(rect.x + rect.width, rect.y + rect.height),
  ];
  return {
    x: Math.min(...corners.map((c) => c.x)),
    y: Math.max(...corners.map((c) => c.y)),
  };
}
