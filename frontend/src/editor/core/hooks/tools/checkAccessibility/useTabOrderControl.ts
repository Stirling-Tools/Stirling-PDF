import { createContext, useContext } from "react";
import type { FileId } from "@editor/types/file";
import { useReviewTabOrder } from "@editor/tools/pdfTextEditor/store/reviewTabOrder";

/** Whether a checked file's pages tab in structure order as its report has it, and a way to ask the review to make them. */
export interface CheckedFileTabOrder {
  fileId: FileId;
  followsStructure: boolean;
  editable: boolean;
  /** Opens the file in the review, which sets structure tab order as an unsaved edit. */
  request: () => void;
}

/** The report's file's tab order; null where the report cannot change it. */
export const TabOrderContext = createContext<CheckedFileTabOrder | null>(null);

export interface TabOrderControl {
  /** Unsaved review edits included. */
  followsStructure: boolean;
  editable: boolean;
  set: () => void;
}

/**
 * The report's file's tab order: the review's while the review has the file
 * open, so a change there shows as the unsaved edit it is; the report's
 * otherwise. Subscribes to the review, so call it in the controls that show it.
 */
export function useTabOrderControl(): TabOrderControl | null {
  const file = useContext(TabOrderContext);
  const review = useReviewTabOrder();
  if (!file) return null;
  if (review?.fileId === file.fileId)
    return {
      followsStructure: review.followsStructure,
      editable: review.editable,
      set: review.set,
    };
  return {
    followsStructure: file.followsStructure,
    editable: file.editable,
    set: file.request,
  };
}
