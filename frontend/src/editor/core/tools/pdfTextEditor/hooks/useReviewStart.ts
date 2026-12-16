import { useEffect } from "react";
import type { FileId } from "@editor/types/file";
import { useEditorState } from "@editor/tools/pdfTextEditor/hooks/useEditorStore";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  reviewMode,
  type ReviewModeState,
} from "@editor/tools/pdfTextEditor/store/reviewMode";
import { goToFix } from "@editor/tools/pdfTextEditor/util/reviewFix";
import { SetMarkedTaggedCommand } from "@editor/tools/pdfTextEditor/commands/SetMarkedTaggedCommand";
import { SetStructureTabOrderCommand } from "@editor/tools/pdfTextEditor/commands/SetStructureTabOrderCommand";
import { tagAllPages } from "@editor/tools/pdfTextEditor/hooks/useBulkTagging";
import { canEditReadingOrder } from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";
import { useEditorSession } from "@editor/tools/pdfTextEditor/store/EditorSession";

interface Options {
  store: EditorStore;
  startAt: ReviewModeState["startAt"];
  sourceFileId: FileId | null;
  setActiveFileId: (fileId: FileId) => void;
  showViewer: () => void;
}

/**
 * Opens a review where `startAt` points: the viewer first, moved to the file,
 * then the fix (goToFix) or the reading order. A reading order the file cannot
 * have leaves the review at its start.
 */
export function useReviewStart({
  store,
  startAt,
  sourceFileId,
  setActiveFileId,
  showViewer,
}: Options): void {
  // Once per request: the user may leave the viewer while the file opens.
  useEffect(() => {
    if (startAt) showViewer();
  }, [startAt, showViewer]);

  // Not while a file switch is still settling: the store can report a
  // document before it has its pages, which hold no runs or tags until read.
  const ready = useEditorState(
    store,
    (s) => s.hasDocument && !s.loading && s.pages.length > 0,
  );
  // goToFix falls back to the session's page reveal, registered after first commit.
  const session = useEditorSession();
  useEffect(() => {
    if (!startAt) return;
    if (startAt.fileId !== sourceFileId) {
      setActiveFileId(startAt.fileId);
      return;
    }
    const doc = store.document;
    if (!ready || !doc || !session) return;
    reviewMode.set({ startAt: null });
    const { target, pageIndex } = startAt;
    if (target === null) return;
    if (target === "readingOrder") {
      if (canEditReadingOrder(doc))
        reviewMode.set({ editingReadingOrder: true });
      return;
    }
    if (target === "markedTagged" || target === "tabOrder") {
      // A document-wide setting with no control to go to. Like a tag, it waits
      // for Save, so a save never carries tag edits the user has not chosen to keep.
      applyDocumentSetting(store, startAt);
      return;
    }
    if (startAt.autoTag) {
      void autoTag(store).then(() => goToFix(store, pageIndex, target));
    } else {
      void goToFix(store, pageIndex, target);
    }
  }, [startAt, sourceFileId, ready, session, store, setActiveFileId]);

  // A file that can't open leaves nothing to fix, and a request left pending
  // would pull the viewer back to it on the next file switch. Only this file's
  // load counts: an error still showing from the last file is not its failure.
  const waiting = !!startAt && startAt.fileId === sourceFileId;
  useEffect(() => {
    if (!waiting) return;
    let loadStarted = store.getState().loading;
    return store.subscribe((s) => {
      if (s.loading) loadStarted = true;
      else if (loadStarted && s.error) reviewMode.dropRequests();
    });
  }, [waiting, store]);
}

function applyDocumentSetting(
  store: EditorStore,
  startAt: NonNullable<ReviewModeState["startAt"]>,
): void {
  const doc = store.document;
  if (!doc) return;
  if (startAt.target === "tabOrder") {
    if (doc.canSetStructureTabOrder() && !doc.tabOrderFollowsStructure()) {
      store.dispatch(new SetStructureTabOrderCommand());
    }
    return;
  }
  const marked = startAt.marked ?? true;
  if (doc.canSetMarkedTagged() && doc.markedTagged() !== marked) {
    store.dispatch(new SetMarkedTaggedCommand(marked));
  }
}

/**
 * Tags every page, mirroring its progress into reviewMode: the editor's own
 * progress shows in its sidebar, which a review keeps hidden.
 */
async function autoTag(store: EditorStore): Promise<void> {
  reviewMode.set({ autoTagProgress: { current: 0, total: 1 } });
  const stop = store.subscribe(({ progress }) => {
    if (progress) {
      reviewMode.set({
        autoTagProgress: { current: progress.current, total: progress.total },
      });
    }
  });
  try {
    await tagAllPages(store);
  } finally {
    stop();
    reviewMode.set({ autoTagProgress: null });
  }
}
