import { useCallback, useState } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import {
  prefitInSlices,
  scanRunsToFit,
  type ScanFitTarget,
} from "@editor/tools/pdfTextEditor/commands/scanFitSlices";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";

/** Fits any scanned targets in slices first, then dispatches `build()` as one undo step and resolves to it; `busy` while fitting. Null when the document changed meanwhile, `build()` returned nothing, or the step failed. */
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
      return store.dispatch(step) ? step : null;
    },
    [store],
  );
  return { busy, dispatch };
}
