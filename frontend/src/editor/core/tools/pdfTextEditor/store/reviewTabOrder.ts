import { useSyncExternalStore } from "react";
import type { FileId } from "@editor/types/file";

/** Whether every page of the file the review has open tabs in structure order, for the accessibility report. */
export interface ReviewTabOrder {
  fileId: FileId;
  /** Unsaved edits included. */
  followsStructure: boolean;
  /** False when the save cannot write it, as for an encrypted file. */
  editable: boolean;
  /** Sets structure tab order on every page as an undoable edit, written by the review's next save. */
  set: () => void;
}

let current: ReviewTabOrder | null = null;
const listeners = new Set<() => void>();

/** Module state because the report and the review mount in separate trees. */
export const reviewTabOrder = {
  get: (): ReviewTabOrder | null => current,
  set(next: ReviewTabOrder | null): void {
    current = next;
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useReviewTabOrder(): ReviewTabOrder | null {
  return useSyncExternalStore(
    reviewTabOrder.subscribe,
    reviewTabOrder.get,
    reviewTabOrder.get,
  );
}
