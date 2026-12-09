import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { RetagBlockCommand } from "@editor/tools/pdfTextEditor/commands/RetagBlockCommand";
import { RetagInnerCommand } from "@editor/tools/pdfTextEditor/commands/RetagInnerCommand";
import {
  SetBlockGroupCommand,
  type GroupRun,
} from "@editor/tools/pdfTextEditor/commands/SetBlockGroupCommand";
import {
  TagTextCommand,
  taggedTogether,
} from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { BlockGroupType } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { innermostMcid } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import type { TextRunSnapshot } from "@editor/tools/pdfTextEditor/types";
import { innerTags } from "@editor/tools/pdfTextEditor/util/textAccessibility";

export function groupRuns(runs: readonly TextRunSnapshot[]): GroupRun[] {
  return runs.map((run) => ({ pageIndex: run.pageIndex, runId: run.id }));
}

/**
 * The steps letting each of `runs`' blocks become a member of a `type`
 * group: untagged text tagged as a paragraph, and other text retagged as
 * one. Null unless every block can be one, holding no text but `runs`', and
 * in no group of another type; with `blockEach`, also unless no two runs
 * share a block.
 */
export function joinGroupSteps(
  doc: EditorDocument,
  type: BlockGroupType,
  runs: readonly TextRunSnapshot[],
  blockEach = false,
): Command[] | null {
  const steps: Command[] = [];
  const blocks = new Set<string>();
  const members = new Set(runs.map((run) => run.id));
  const tagged = new Set<string>();
  for (const run of runs) {
    const { pageIndex, mcid } = run;
    const structure = doc.structure(pageIndex);
    if (mcid === undefined || !structure.owns(mcid)) {
      if (tagged.has(run.id)) continue;
      const together = run.inForm
        ? null
        : taggedTogether(doc, pageIndex, run.id);
      // Tagging it would take text other than members' into its block.
      if (
        !together ||
        together.imageIds.length > 0 ||
        together.runIds.some((id) => !members.has(id)) ||
        (blockEach && together.runIds.length > 1)
      ) {
        return null;
      }
      for (const id of together.runIds) tagged.add(id);
      steps.push(new TagTextCommand({ pageIndex, runId: run.id, as: "P" }));
      continue;
    }
    const block = structure.block(mcid);
    const key = block && doc.documentBlockId(pageIndex, block.key);
    if (!block || !key || run.inForm) return null;
    if (blocks.has(key)) {
      if (blockEach) return null;
      continue;
    }
    // Joining moves the whole block, so it must hold nothing but members.
    if (!onlyMembers(doc, pageIndex, block.key, members)) return null;
    blocks.add(key);
    const blocker = doc.cannotGroup(pageIndex, mcid);
    if (blocker === "grouped") {
      if (doc.groupOf(pageIndex, mcid)?.type !== type) return null;
    } else if (
      blocker === "not-paragraph" &&
      doc.cannotRetagAs(pageIndex, mcid, "P") === null
    ) {
      steps.push(new RetagBlockCommand({ pageIndex, mcid, type: "P" }));
    } else if (blocker) {
      return null;
    }
  }
  return steps;
}

/**
 * One undo step taking the blocks of `runs` in a group out of it, removing
 * the labels of those that were list items; null when none is in one.
 */
export function leaveGroupsCommand(
  doc: EditorDocument,
  runs: readonly TextRunSnapshot[],
): Command | null {
  const members = runs.filter(
    (run) =>
      run.mcid !== undefined && doc.groupOf(run.pageIndex, run.mcid) !== null,
  );
  if (members.length === 0) return null;
  const labels = members
    .filter((run) => doc.groupOf(run.pageIndex, run.mcid!)?.type === "L")
    .flatMap((run) =>
      innerTags(doc, run)
        .filter((tag) => tag.role.type === "Lbl" && tag.removable)
        .map(
          (tag) =>
            new RetagInnerCommand({
              pageIndex: run.pageIndex,
              key: tag.key,
              type: null,
            }),
        ),
    );
  return new CompositeCommand([
    ...labels,
    new SetBlockGroupCommand({ type: null, runs: groupRuns(members) }),
  ]);
}

/** True when block `key` draws nothing on the page but the runs `members` names. */
function onlyMembers(
  doc: EditorDocument,
  pageIndex: number,
  key: string,
  members: ReadonlySet<string>,
): boolean {
  const page = doc.page(pageIndex);
  const structure = doc.structure(pageIndex);
  const inBlock = (mcid: number | null) =>
    mcid !== null && structure.block(mcid)?.key === key;
  return (
    page.runs.every(
      (run) => !inBlock(innermostMcid(run.tagMarks)) || members.has(run.id),
    ) && !page.images.some((image) => inBlock(image.mcid))
  );
}
