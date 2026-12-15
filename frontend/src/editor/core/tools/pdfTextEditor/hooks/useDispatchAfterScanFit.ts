import { useCallback, useState } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import {
  prefitInSlices,
  scanRunsToFit,
  type ScanFitTarget,
} from "@editor/tools/pdfTextEditor/commands/scanFitSlices";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";

/** Fits any scanned targets in slices first, then dispatches `build()` as one undo step and resolves to it; `busy` while fitting, and nothing dispatches (null) if the document changed meanwhile or `build()` returned nothing. */
export function useDispatchAfterScanFit(store: EditorStore) {
  const [busy, setBusy] = useState(false);
  const dispatch = useCallback(
    async (
      targets: ScanFitTarget[],
      build: () => Command[],
    ): Promise<Command | null> => {
      const doc = store.document;
      if (!doc) return null;
      const unfitted = scanRunsToFit(doc, targets);
      if (unfitted.length > 0) {
        setBusy(true);
        try {
          await prefitInSlices(doc, unfitted);
        } finally {
          setBusy(false);
        }
        if (store.document !== doc) return null;
      }
      const cmds = build();
      if (cmds.length === 0) return null;
      const step = cmds.length === 1 ? cmds[0] : new CompositeCommand(cmds);
      store.dispatch(step);
      return step;
    },
    [store],
  );
  return { busy, dispatch };
}
