import { useMemo } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import {
  groupRuns,
  joinGroupSteps,
} from "@editor/tools/pdfTextEditor/commands/groupMembership";
import { SetBlockGroupCommand } from "@editor/tools/pdfTextEditor/commands/SetBlockGroupCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type {
  SelectionState,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import { detectContents } from "@editor/tools/pdfTextEditor/util/contentsDetection";

/**
 * The table of contents the selected text is in: one the session tags, which
 * can be untagged, or lines the page lays out as one, which can be tagged.
 */
export type ContentsControl =
  | { kind: "tagged"; entries: number; onUntag: () => void }
  | { kind: "untagged"; entries: number; onTag: () => void };

/**
 * The table of contents the selected text is in, tagged or laid out as one.
 * Null for any other selection, and for text in neither.
 */
export function useContentsAccessibility(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
): ContentsControl | null {
  return useMemo(() => {
    const doc = store.document;
    if (!doc || selection.imageIds.length > 0 || selection.shapeIds.length) {
      return null;
    }
    const ids = new Set(selection.runIds);
    const page = state.pages.find((p) => p.runs.some((r) => ids.has(r.id)));
    const run = page?.runs.find((r) => ids.has(r.id));
    if (!page || !run) return null;
    const group =
      run.mcid === undefined ? null : doc.groupOf(page.pageIndex, run.mcid);
    if (group?.type === "TOC") {
      const entries = state.pages
        .flatMap((p) => p.runs)
        .filter(
          (r) =>
            r.mcid !== undefined &&
            doc.groupOf(r.pageIndex, r.mcid)?.key === group.key,
        );
      return {
        kind: "tagged",
        entries: group.size,
        onUntag: () =>
          store.dispatch(
            new SetBlockGroupCommand({ type: null, runs: groupRuns(entries) }),
          ),
      };
    }
    const laidOut = detectContents(page).find((entries) =>
      entries.some((entry) => entry.id === run.id),
    );
    if (!laidOut || !contentsCommand(doc, laidOut)) return null;
    return {
      kind: "untagged",
      entries: laidOut.length,
      onTag: () => {
        const command = contentsCommand(doc, laidOut);
        if (command) store.dispatch(command);
      },
    };
  }, [store, state.pages, selection]);
}

/**
 * One undo step making each of `runs`' blocks an entry of a table of
 * contents (joinGroupSteps). Null unless every block can be an entry.
 */
function contentsCommand(
  doc: EditorDocument,
  runs: readonly TextRunSnapshot[],
): Command | null {
  const steps = joinGroupSteps(doc, "TOC", runs);
  if (!steps) return null;
  return new CompositeCommand([
    ...steps,
    new SetBlockGroupCommand({ type: "TOC", runs: groupRuns(runs) }),
  ]);
}
