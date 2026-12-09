import { useMemo } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { RetagBlockCommand } from "@editor/tools/pdfTextEditor/commands/RetagBlockCommand";
import { SetBlockGroupCommand } from "@editor/tools/pdfTextEditor/commands/SetBlockGroupCommand";
import {
  TagTextCommand,
  taggedTogether,
} from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { innermostMcid } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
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
            new SetBlockGroupCommand({ type: null, runs: runRefs(entries) }),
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

/** True when block `key` draws nothing on the page but the runs `entries` names. */
function onlyEntries(
  doc: EditorDocument,
  pageIndex: number,
  key: string,
  entries: ReadonlySet<string>,
): boolean {
  const page = doc.page(pageIndex);
  const structure = doc.structure(pageIndex);
  const inBlock = (mcid: number | null) =>
    mcid !== null && structure.block(mcid)?.key === key;
  return (
    page.runs.every(
      (run) => !inBlock(innermostMcid(run.tagMarks)) || entries.has(run.id),
    ) && !page.images.some((image) => inBlock(image.mcid))
  );
}

function runRefs(runs: readonly TextRunSnapshot[]) {
  return runs.map((run) => ({ pageIndex: run.pageIndex, runId: run.id }));
}

/**
 * One undo step making each of `runs`' blocks an entry of a table of
 * contents: untagged text is tagged as a paragraph and other text retagged
 * as one first. Null unless every block can be an entry.
 */
function contentsCommand(
  doc: EditorDocument,
  runs: readonly TextRunSnapshot[],
): Command | null {
  const steps: Command[] = [];
  const blocks = new Set<string>();
  const entries = new Set(runs.map((run) => run.id));
  const tagged = new Set<string>();
  for (const run of runs) {
    const { pageIndex, mcid } = run;
    const structure = doc.structure(pageIndex);
    if (mcid === undefined || !structure.owns(mcid)) {
      if (tagged.has(run.id)) continue;
      const together = run.inForm
        ? null
        : taggedTogether(doc, pageIndex, run.id);
      // Tagging it would take text other than entries into its entry.
      if (
        !together ||
        together.imageIds.length > 0 ||
        together.runIds.some((id) => !entries.has(id))
      ) {
        return null;
      }
      for (const id of together.runIds) tagged.add(id);
      blocks.add(`run:${run.id}`);
      steps.push(new TagTextCommand({ pageIndex, runId: run.id, as: "P" }));
      continue;
    }
    const block = structure.block(mcid);
    const key = block && doc.documentBlockId(pageIndex, block.key);
    if (!block || !key || run.inForm) return null;
    if (blocks.has(key)) continue;
    // Grouping moves the whole block, so it must hold nothing but entries.
    if (!onlyEntries(doc, pageIndex, block.key, entries)) return null;
    blocks.add(key);
    const blocker = doc.cannotGroup(pageIndex, mcid);
    const retags =
      blocker === "not-paragraph" &&
      doc.cannotRetagAs(pageIndex, mcid, "P") === null;
    if (retags) {
      steps.push(new RetagBlockCommand({ pageIndex, mcid, type: "P" }));
    } else if (blocker && blocker !== "grouped") {
      return null;
    }
  }
  if (blocks.size === 0) return null;
  return new CompositeCommand([
    ...steps,
    new SetBlockGroupCommand({ type: "TOC", runs: runRefs(runs) }),
  ]);
}
