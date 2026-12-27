import { useCallback, useEffect } from "react";
import type { FileId } from "@editor/types/file";
import { SetStructureTabOrderCommand } from "@editor/tools/pdfTextEditor/commands/SetStructureTabOrderCommand";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import { reviewTabOrder } from "@editor/tools/pdfTextEditor/store/reviewTabOrder";

/**
 * While reviewing, publishes whether the open file's pages tab in structure order
 * for the report, and takes the report's request to make them as an undoable edit,
 * written by the review's next Save.
 */
export function useReviewTabOrderBridge(
  store: EditorStore,
  state: EditorViewState,
  sourceFileId: FileId | null,
  reviewing: boolean,
): void {
  const doc = store.document;
  const ready =
    reviewing && !state.loading && state.hasDocument && doc !== null;
  const editable = ready && doc.canSetStructureTabOrder();
  const set = useCallback(() => {
    if (store.document?.tabOrderFollowsStructure() !== false) return;
    store.dispatch(new SetStructureTabOrderCommand());
  }, [store]);

  // Published from the store's own notification rather than a render, so the
  // report's controls re-render with the editor instead of a commit later.
  useEffect(() => {
    if (!ready || !sourceFileId) return;
    const publish = () => {
      const followsStructure = store.getState().tabOrderFollowsStructure;
      const published = reviewTabOrder.get();
      if (
        published?.fileId === sourceFileId &&
        published.followsStructure === followsStructure &&
        published.editable === editable &&
        published.set === set
      )
        return;
      reviewTabOrder.set({
        fileId: sourceFileId,
        followsStructure,
        editable,
        set,
      });
    };
    publish();
    const unsubscribe = store.subscribe(publish);
    return () => {
      unsubscribe();
      if (reviewTabOrder.get()?.fileId === sourceFileId)
        reviewTabOrder.set(null);
    };
  }, [ready, sourceFileId, editable, set, store]);
}
