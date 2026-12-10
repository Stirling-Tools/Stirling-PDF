import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type {
  EditorDocument,
  MemberPlace,
  SessionGroup,
} from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { BlockGroupType } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { innermostMcid } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";

export interface GroupRun {
  pageIndex: number;
  runId: string;
  /** Where its block sits in the group; at the top, unnumbered, when absent. */
  place?: MemberPlace;
}

/**
 * Make the blocks the runs' text belongs to members of a `type` group, such
 * as entries of a table of contents (EditorDocument.joinGroup), each placed
 * as its run says, or with null take them out of theirs. The
 * runs' MCIDs are read when applied, so this can follow commands in the same
 * step that tag or retag the text. Only the tree changes, so the page is
 * never regenerated.
 */
export class SetBlockGroupCommand implements Command {
  readonly type = "set-block-group";
  private readonly groupType: BlockGroupType | null;
  private readonly runs: readonly GroupRun[];
  private before: ReadonlyMap<string, SessionGroup> | null = null;

  constructor(opts: {
    type: BlockGroupType | null;
    runs: readonly GroupRun[];
  }) {
    this.groupType = opts.type;
    this.runs = opts.runs;
  }

  apply(doc: EditorDocument): void {
    const before = doc.groupState();
    try {
      for (const { pageIndex, runId, place } of this.runs) {
        const run = doc.page(pageIndex).findRun(runId);
        const mcid = run ? innermostMcid(run.tagMarks) : null;
        if (mcid === null) throw new Error("untagged text");
        if (this.groupType) {
          doc.joinGroup(this.groupType, pageIndex, mcid, place);
        } else {
          doc.leaveGroup(pageIndex, mcid);
        }
      }
    } catch {
      doc.restoreGroups(before);
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.inspector.accessibility.cannotGroup",
            "These blocks can't be grouped.",
          ),
        ),
      );
    }
    this.before = before;
  }

  revert(doc: EditorDocument): void {
    if (!this.before) return;
    doc.restoreGroups(this.before);
    this.before = null;
  }
}
