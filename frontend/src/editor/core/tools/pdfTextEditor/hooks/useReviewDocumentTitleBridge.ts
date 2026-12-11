import { useEffect } from "react";
import type { FileId } from "@editor/types/file";
import { SetDocumentTitleCommand } from "@editor/tools/pdfTextEditor/commands/SetDocumentTitleCommand";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import { reviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";

/**
 * While reviewing, publishes the open file's title for the report, and applies a
 * title the report set for that file once its document is open, as an undoable
 * edit that waits for Save like any tag.
 */
export function useReviewDocumentTitleBridge(
  store: EditorStore,
  state: EditorViewState,
  sourceFileId: FileId | null,
  reviewing: boolean,
): void {
  const doc = store.document;
  const ready =
    reviewing && !state.loading && state.hasDocument && doc !== null;
  const editable = ready && doc.canSetDocumentTitle();
  const title = state.documentTitle;
  const complete = state.documentTitleComplete;

  useEffect(() => {
    if (!ready || !sourceFileId) return;
    const sync = () => {
      const { requested, open } = reviewDocumentTitle.get();
      if (requested?.fileId === sourceFileId) {
        reviewDocumentTitle.set({ requested: null });
        const wanted = requested.title ?? title;
        if (editable && wanted !== null && (wanted !== title || !complete)) {
          // The dispatch changes the title, and this effect runs again with it.
          store.dispatch(new SetDocumentTitleCommand(wanted));
          return;
        }
      }
      if (
        open?.fileId !== sourceFileId ||
        open.title !== title ||
        open.complete !== complete ||
        open.editable !== editable
      ) {
        reviewDocumentTitle.set({
          open: { fileId: sourceFileId, title, complete, editable },
        });
      }
    };
    sync();
    const unsubscribe = reviewDocumentTitle.subscribe(sync);
    return () => {
      unsubscribe();
      if (reviewDocumentTitle.get().open?.fileId === sourceFileId) {
        reviewDocumentTitle.set({ open: null });
      }
    };
  }, [ready, sourceFileId, title, complete, editable, store]);
}
