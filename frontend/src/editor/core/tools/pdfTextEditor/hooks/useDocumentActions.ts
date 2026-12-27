import { useMemo } from "react";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { SetLockCommand } from "@editor/tools/pdfTextEditor/commands/SetLockCommand";

/** Changes that sweep the whole document rather than the selection, each one undo step. */
export function useDocumentActions(store: EditorStore) {
  return useMemo(
    () => ({
      /** Unlock every locked run and image. */
      unlockAll: () => {
        const doc = store.document;
        if (!doc) return;
        // Locks belong to this session, so only pages already read hold any.
        const cmds: Command[] = [];
        for (const page of doc.loadedPages()) {
          for (const run of page.runs) {
            if (run.locked)
              cmds.push(
                new SetLockCommand({
                  pageIndex: page.index,
                  runId: run.id,
                  locked: false,
                }),
              );
          }
          for (const image of page.images) {
            if (image.locked)
              cmds.push(
                new SetLockCommand({
                  pageIndex: page.index,
                  imageId: image.id,
                  locked: false,
                }),
              );
          }
        }
        if (cmds.length === 1) store.dispatch(cmds[0]);
        else if (cmds.length > 1) store.dispatch(new CompositeCommand(cmds));
      },
    }),
    [store],
  );
}
