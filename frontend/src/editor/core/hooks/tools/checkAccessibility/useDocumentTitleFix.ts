import { createContext, useContext } from "react";
import type { FileId } from "@editor/types/file";
import { useReviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";

/** A checked file's title as its report has it, and a way to ask the review to write it everywhere it belongs. */
export interface CheckedFileTitle {
  fileId: FileId;
  title: string | null;
  editable: boolean;
  /**
   * Opens the file in the review, which sets `title`, shown by viewers, as an
   * unsaved edit. Null sets the file's own title.
   */
  request: (title: string | null) => void;
}

/** The report's file's title; null where the report cannot change it. */
export const DocumentTitleContext = createContext<CheckedFileTitle | null>(
  null,
);

export interface DocumentTitleFix {
  /** Unsaved review edits included. */
  done: boolean;
  editable: boolean;
  apply: () => void;
}

/**
 * The fix for a title the file has but does not carry everywhere: the review's
 * while the review has the file open, the report's otherwise. Null when there is
 * no title to fix with, which only typing one can give. Subscribes to the
 * review, so call it in the controls that show it.
 */
export function useDocumentTitleFix(): DocumentTitleFix | null {
  const file = useContext(DocumentTitleContext);
  const { open } = useReviewDocumentTitle();
  if (!file) return null;
  const live = open?.fileId === file.fileId ? open : null;
  const title = live ? live.title : file.title;
  if (title === null) return null;
  return {
    done: live?.complete ?? false,
    editable: live ? live.editable : file.editable,
    apply: () => file.request(null),
  };
}
