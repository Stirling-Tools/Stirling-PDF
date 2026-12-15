import { useSyncExternalStore } from "react";
import type { FileId } from "@editor/types/file";

/**
 * Carries the document title between the accessibility report and the review's
 * editor. The report asks for a title; the editor applies it as an undoable step,
 * and reports the title its open file has now.
 */
export interface ReviewDocumentTitleState {
  /** The review's open file and its title, unsaved edits included. */
  open: {
    fileId: FileId;
    title: string | null;
    /** See EditorDocument.documentTitleComplete. */
    complete: boolean;
    editable: boolean;
  } | null;
  /**
   * A title the report set, waiting for the review to open its file. A null
   * title writes the file's own title everywhere it belongs: the report reads
   * only the Info /Title, which may not be the title the file carries in XMP.
   */
  requested: { fileId: FileId; title: string | null } | null;
}

let state: ReviewDocumentTitleState = { open: null, requested: null };
const listeners = new Set<() => void>();

export const reviewDocumentTitle = {
  get: (): ReviewDocumentTitleState => state,
  set(patch: Partial<ReviewDocumentTitleState>): void {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useReviewDocumentTitle(): ReviewDocumentTitleState {
  return useSyncExternalStore(
    reviewDocumentTitle.subscribe,
    reviewDocumentTitle.get,
    reviewDocumentTitle.get,
  );
}
