import { useSyncExternalStore } from "react";
import type { FileId } from "@editor/types/file";
import type { AccessibilityFixTarget } from "@editor/utils/accessibilityFixes";
import { currentEditorSession } from "@editor/tools/pdfTextEditor/store/EditorSession";
import { reviewLanguage } from "@editor/tools/pdfTextEditor/store/reviewLanguage";
import { reviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";
import { reviewFontEmbedding } from "@editor/tools/pdfTextEditor/store/reviewFontEmbedding";

/** Where a review can open: at a fix, or on the reading order. */
export type ReviewStartTarget = AccessibilityFixTarget | "readingOrder";

export interface ReviewModeState {
  /** The editor is in accessibility review: tags on show, quick-tag card on. */
  reviewing: boolean;
  /** Tagging an item moves straight on to the next one still to do. */
  autoAdvance: boolean;
  /** Every item shows its outline and tag on the page; off, only the selected one does. */
  showAllTags: boolean;
  /** The panel shows the reading order in place of the report, and the pages show its numbers instead of their tags. */
  editingReadingOrder: boolean;
  /**
   * Where the editor should open the review, in the viewer, once that file is
   * open: `target` on or after the page, or the file alone when null.
   */
  startAt: {
    fileId: FileId;
    pageIndex: number;
    target: ReviewStartTarget | null;
    /** Tag every page automatically (tagAllPages) before going to `target`. */
    autoTag?: boolean;
    /**
     * For `autoTag`: whether the report found fonts the file does not embed,
     * which auto-tag embeds first. Undefined until the report answers.
     */
    embedFonts?: boolean;
    /** For "markedTagged", the flag to set; true when absent. */
    marked?: boolean;
  } | null;
  /** How far an automatic tagging of every page has got; null when none runs. */
  autoTagProgress: { current: number; total: number } | null;
  /** The user asked to close; the editor answers once it has dealt with unsaved tags. */
  closeRequested: boolean;
}

let state: ReviewModeState = {
  reviewing: false,
  autoAdvance: true,
  showAllTags: true,
  editingReadingOrder: false,
  startAt: null,
  closeRequested: false,
  autoTagProgress: null,
};
const listeners = new Set<() => void>();

/**
 * Whether the editor is reviewing accessibility. Module state, so a review can start
 * before the editor mounts; it lasts until closed, whatever the tool.
 */
export const reviewMode = {
  get: (): ReviewModeState => state,
  set(patch: Partial<ReviewModeState>): void {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  },
  close(): void {
    reviewMode.dropRequests();
    reviewMode.set({
      reviewing: false,
      closeRequested: false,
      editingReadingOrder: false,
    });
  },
  /**
   * Drops everything the report asked of a file (where to start, its language,
   * title, font embedding). Call it when that file won't open: a request left
   * pending applies, unasked, the next time the file is reviewed.
   */
  dropRequests(): void {
    reviewLanguage.set({ requested: null });
    reviewDocumentTitle.set({ requested: null });
    reviewFontEmbedding.set({ requested: null });
    reviewMode.set({ startAt: null });
  },
  /** Closes now when no editor is open, else leaves it to the editor's prompt. */
  requestClose(): void {
    if (currentEditorSession()) reviewMode.set({ closeRequested: true });
    else reviewMode.close();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useReviewMode(): ReviewModeState {
  return useSyncExternalStore(reviewMode.subscribe, reviewMode.get);
}

/**
 * Whether a review is on, re-rendering only when that flips. While it is, the editor
 * tags but does not edit: no typing, moving, resizing, tables or inserting.
 */
export function useReviewing(): boolean {
  return useSyncExternalStore(reviewMode.subscribe, () => state.reviewing);
}

/** Whether the review is showing the reading order, re-rendering only when that flips. */
export function useEditingReadingOrder(): boolean {
  return useSyncExternalStore(
    reviewMode.subscribe,
    () => state.reviewing && state.editingReadingOrder,
  );
}
