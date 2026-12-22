import { useMemo } from "react";
import { createPortal } from "react-dom";
import { ReadingOrderView } from "@editor/tools/pdfTextEditor/components/review/ReadingOrderView";
import { ReviewSummary } from "@editor/tools/pdfTextEditor/components/review/ReviewSummary";
import type { Controller } from "@editor/tools/pdfTextEditor/components/toolbar/toolbarShared";
import type { ReviewProgress } from "@editor/tools/pdfTextEditor/hooks/useAccessibilityProgress";
import { useBulkTagging } from "@editor/tools/pdfTextEditor/hooks/useBulkTagging";
import { useHeadingOutline } from "@editor/tools/pdfTextEditor/hooks/useHeadingOutline";
import {
  canEditReadingOrder,
  useReadingOrder,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  reviewMode,
  useReviewMode,
} from "@editor/tools/pdfTextEditor/store/reviewMode";
import { useReviewPanelSlot } from "@editor/tools/pdfTextEditor/store/reviewPanelSlot";

/**
 * Shows the review's document-wide state in the accessibility tool panel,
 * when that panel is open, or the reading order in its place.
 */
export function ReviewDocumentPanel({
  store,
  state,
  controller,
  review,
}: {
  store: EditorStore;
  state: EditorViewState;
  controller: Controller;
  review: ReviewProgress;
}) {
  const slot = useReviewPanelSlot();
  const shown = slot !== null;
  const { editingReadingOrder } = useReviewMode();
  const editorDocument = store.document;
  const treatedAsTagged = useMemo(
    () => !!editorDocument?.treatAsTagged(),
    [editorDocument],
  );
  const headings = useHeadingOutline(store, state, shown && treatedAsTagged);
  const bulkTagging = useBulkTagging(store, state, shown && treatedAsTagged);
  const readingOrder = useReadingOrder(
    store,
    state,
    review.current,
    shown && treatedAsTagged && editingReadingOrder,
  );
  const canOrder = !!editorDocument && canEditReadingOrder(editorDocument);
  if (!slot) return null;
  if (editingReadingOrder) {
    return createPortal(
      <ReadingOrderView
        control={readingOrder}
        onBack={() => reviewMode.set({ editingReadingOrder: false })}
      />,
      slot,
    );
  }
  return createPortal(
    <ReviewSummary
      progress={review}
      review={treatedAsTagged ? controller.accessibilityReview : null}
      untaggedPages={bulkTagging.untaggedPages}
      headingOutline={headings.outline}
      onSelectHeading={headings.selectHeading}
      onOpenReadingOrder={
        canOrder ? () => reviewMode.set({ editingReadingOrder: true }) : null
      }
    />,
    slot,
  );
}
