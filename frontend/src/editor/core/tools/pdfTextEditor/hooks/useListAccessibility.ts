import { useMemo } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import {
  joinGroupSteps,
  leaveGroupsCommand,
} from "@editor/tools/pdfTextEditor/commands/groupMembership";
import { SetBlockGroupCommand } from "@editor/tools/pdfTextEditor/commands/SetBlockGroupCommand";
import { SetFileListUntaggedCommand } from "@editor/tools/pdfTextEditor/commands/SetFileListUntaggedCommand";
import {
  rangeTagTypes,
  TagTextRangeCommand,
} from "@editor/tools/pdfTextEditor/commands/TagTextRangeCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { SelectionState } from "@editor/tools/pdfTextEditor/types";
import {
  detectLists,
  type LaidOutItem,
} from "@editor/tools/pdfTextEditor/util/listDetection";
import { innerTags } from "@editor/tools/pdfTextEditor/util/textAccessibility";

/**
 * The list the selected text is in: one the session or the file tags, which
 * can be untagged, or lines the page lays out as one or a list of the
 * file's the session untagged, which can be tagged.
 */
export type ListControl =
  /** `onUntag` is null when the list cannot be changed. */
  | { kind: "tagged"; items: number; onUntag: (() => void) | null }
  | { kind: "untagged"; items: number; onTag: () => void };

/**
 * The list the selected text is in, tagged or laid out as one. Null for any
 * other selection, and for text in neither.
 */
export function useListAccessibility(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
): ListControl | null {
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
    if (group?.type === "L") {
      const items = state.pages
        .flatMap((p) => p.runs)
        .filter(
          (r) =>
            r.mcid !== undefined &&
            doc.groupOf(r.pageIndex, r.mcid)?.key === group.key,
        );
      return {
        kind: "tagged",
        items: group.size,
        onUntag: () => {
          const command = leaveGroupsCommand(doc, items);
          if (command) store.dispatch(command);
        },
      };
    }
    const fileList =
      run.mcid === undefined ? null : doc.fileList(page.pageIndex, run.mcid);
    if (fileList) {
      const { key, items, cannotEdit } = fileList;
      return {
        kind: "tagged",
        items,
        onUntag: cannotEdit
          ? null
          : () =>
              store.dispatch(
                new SetFileListUntaggedCommand({ key, untagged: true }),
              ),
      };
    }
    const untaggedFile =
      run.mcid === undefined
        ? null
        : doc.untaggedFileList(page.pageIndex, run.mcid);
    if (untaggedFile) {
      const { key, items } = untaggedFile;
      return {
        kind: "untagged",
        items,
        onTag: () =>
          store.dispatch(
            new SetFileListUntaggedCommand({ key, untagged: false }),
          ),
      };
    }
    const laidOut = detectLists(page).find((items) =>
      items.some((item) => item.run.id === run.id),
    );
    if (!laidOut || !listCommand(doc, laidOut)) return null;
    return {
      kind: "untagged",
      items: laidOut.length,
      onTag: () => {
        const command = listCommand(doc, laidOut);
        if (command) store.dispatch(command);
      },
    };
  }, [store, state.pages, selection]);
}

/**
 * One undo step making each of `items`' blocks an item of a list
 * (joinGroupSteps) at its level, its label tagged as its Lbl. Null unless
 * every item has a block of its own that can be an item, and every label
 * can be an Lbl.
 */
export function listCommand(
  doc: EditorDocument,
  items: readonly LaidOutItem[],
): Command | null {
  const steps = joinGroupSteps(
    doc,
    "L",
    items.map((item) => item.run),
    true,
  );
  if (!steps) return null;
  const labels: Command[] = [];
  for (const { run, label } of items) {
    if (innerTags(doc, run).some((tag) => tag.role.type === "Lbl")) continue;
    // Text the steps tag can be cut once they have; tagged text must allow it now.
    const tagged =
      run.mcid !== undefined && doc.structure(run.pageIndex).owns(run.mcid);
    if (
      tagged &&
      !rangeTagTypes(
        doc,
        run.pageIndex,
        run.id,
        label.start,
        label.end,
      ).includes("Lbl")
    ) {
      return null;
    }
    labels.push(
      new TagTextRangeCommand({
        pageIndex: run.pageIndex,
        runId: run.id,
        start: label.start,
        end: label.end,
        as: "Lbl",
      }),
    );
  }
  return new CompositeCommand([
    ...steps,
    ...labels,
    new SetBlockGroupCommand({
      type: "L",
      runs: items.map(({ run, label, level }) => ({
        pageIndex: run.pageIndex,
        runId: run.id,
        place: { level, numbering: label.numbering },
      })),
    }),
  ]);
}
