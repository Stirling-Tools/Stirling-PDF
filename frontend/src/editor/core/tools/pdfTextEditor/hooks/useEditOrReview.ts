import { useCallback, useEffect } from "react";
import {
  useNavigationActions,
  useNavigationState,
} from "@editor/contexts/NavigationContext";
import { useIsMobile } from "@editor/hooks/useIsMobile";
import {
  useToolWorkflow,
  useToolWorkflowActions,
} from "@editor/contexts/ToolWorkflowContext";
import {
  reviewMode,
  type ReviewModeState,
} from "@editor/tools/pdfTextEditor/store/reviewMode";

/**
 * Switches between editing and the review, which runs only in the accessibility tool.
 * Between those two the one editor store carries unsaved changes without asking.
 */
export function useEditOrReview() {
  const { selectedTool } = useNavigationState();
  const { handleToolSelect, handleToolSelectForced } = useToolWorkflowActions();
  const { requestNavigation } = useNavigationActions().actions;

  /** Opens the review at `startAt`, or where the editor is when null. */
  const startReview = useCallback(
    (startAt: ReviewModeState["startAt"] = null) => {
      if (selectedTool === "checkAccessibility") {
        reviewMode.set({ reviewing: true, startAt });
      } else if (selectedTool === "pdfTextEditor") {
        // Set first, so the review takes over the editor in the commit the tool leaves.
        reviewMode.set({ reviewing: true, startAt });
        handleToolSelectForced("checkAccessibility");
      } else if (startAt) {
        // The tool opens the review itself but at no start, so one asked for is
        // set before it opens; only once the switch goes ahead, or a cancelled
        // one would leave it to run the next time the tool opens.
        requestNavigation(() => {
          reviewMode.set({ reviewing: true, startAt });
          handleToolSelect("checkAccessibility");
        });
      } else {
        // The accessibility tool opens the review itself once it shows a file.
        handleToolSelect("checkAccessibility");
      }
    },
    [selectedTool, handleToolSelect, handleToolSelectForced, requestNavigation],
  );

  const startEditing = useCallback(() => {
    reviewMode.close();
    handleToolSelectForced("pdfTextEditor");
  }, [handleToolSelectForced]);

  return { startReview, startEditing };
}

/** Whether the review can run here: the card has room beside the pages. */
export function useReviewAvailable(): boolean {
  return !useIsMobile();
}

/**
 * Whether to offer the review from outside the accessibility tool. Selecting an
 * unavailable tool does nothing, so a review asked for then would never open.
 */
export function useCanOpenReview(): boolean {
  const { toolRegistry, toolAvailability } = useToolWorkflow();
  return (
    useReviewAvailable() &&
    !!toolRegistry.checkAccessibility &&
    toolAvailability.checkAccessibility?.available !== false
  );
}

/** Ends the review whenever another tool than the accessibility one is picked. Mount once. */
export function useEndReviewOutsideAccessibilityTool(): void {
  const { selectedTool } = useNavigationState();
  useEffect(() => {
    if (selectedTool !== "checkAccessibility" && reviewMode.get().reviewing)
      reviewMode.close();
  }, [selectedTool]);
}
