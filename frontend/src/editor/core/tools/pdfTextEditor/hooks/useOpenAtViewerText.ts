import { useEffect, useRef } from "react";
import { useViewerTextTarget } from "@editor/contexts/viewer/ViewerPageTool";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import { revealOnPage } from "@editor/tools/pdfTextEditor/util/dom";
import { locateViewerText } from "@editor/tools/pdfTextEditor/util/locateViewerText";
import {
  editRunWhenMounted,
  runElement,
} from "@editor/tools/pdfTextEditor/util/editRun";

/** Editors mounted now; the editor remounts once as it opens. */
let mountedEditors = 0;

/**
 * Opens the text the user picked in the viewer for editing, once its page has
 * been read: the run takes focus with that span selected, so typing replaces
 * it. A page without the text leaves the selection alone. A target the editor
 * closes without reaching is dropped, so no later open picks it up.
 */
export function useOpenAtViewerText(
  store: EditorStore,
  sourceFileId: string | null,
): void {
  const { textTarget, clearTextTarget } = useViewerTextTarget();
  // The wait for the run to mount outlives the effect below, which re-runs as
  // soon as the target is taken, so it stops only on unmount.
  const stopWaitRef = useRef<() => void>(() => {});
  useEffect(() => {
    mountedEditors++;
    return () => {
      mountedEditors--;
      stopWaitRef.current();
      // A remount takes over the target; only a real close drops it.
      setTimeout(() => {
        if (mountedEditors === 0) clearTextTarget();
      });
    };
  }, [clearTextTarget]);

  useEffect(() => {
    if (!textTarget) return undefined;
    const attempt = () => {
      if (textTarget.fileId !== sourceFileId) return;
      const state = store.getState();
      if (!state.hasDocument) return;
      const page = state.pages.find(
        (p) => p.pageIndex === textTarget.pageIndex,
      );
      // A page's annotations are filled in when it is read.
      if (!page?.annotations) return;
      clearTextTarget();
      const found = locateViewerText(page, textTarget.text, textTarget.rect);
      if (!found) return;
      store.selection.set({
        runIds: [found.runId],
        imageIds: [],
        shapeIds: [],
        annotationId: null,
        caret: null,
        textRange: found.range,
      });
      revealOnPage(runElement(found.runId), page.pageIndex);
      stopWaitRef.current = editRunWhenMounted(store, found.runId, found.range);
    };
    attempt();
    return store.subscribe(attempt);
  }, [store, sourceFileId, textTarget, clearTextTarget]);
}
