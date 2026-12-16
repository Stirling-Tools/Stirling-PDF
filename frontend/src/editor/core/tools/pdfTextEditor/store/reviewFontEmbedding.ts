import { useSyncExternalStore } from "react";
import type { FileId } from "@editor/types/file";

/**
 * Carries font embedding between the accessibility report and the review's
 * editor. The report asks for it; the editor sends the open file to the server
 * and reopens what comes back.
 */
export interface ReviewFontEmbeddingState {
  /** The review's open file and whether it can be sent now. */
  open: {
    fileId: FileId;
    /** Embedding replaces the file, so it waits until no edit is unsaved. */
    unsaved: boolean;
    /** False when the server cannot take the file, as for an encrypted one. */
    editable: boolean;
    running: boolean;
  } | null;
  /** A file the report asked to embed fonts in, waiting for the review to open it. */
  requested: FileId | null;
}

let state: ReviewFontEmbeddingState = { open: null, requested: null };
const listeners = new Set<() => void>();

/** Module state because the report and the review mount in separate trees. */
export const reviewFontEmbedding = {
  get: (): ReviewFontEmbeddingState => state,
  set(patch: Partial<ReviewFontEmbeddingState>): void {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useReviewFontEmbedding(): ReviewFontEmbeddingState {
  return useSyncExternalStore(
    reviewFontEmbedding.subscribe,
    reviewFontEmbedding.get,
    reviewFontEmbedding.get,
  );
}
