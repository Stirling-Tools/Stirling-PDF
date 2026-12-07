import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { BlockGroupType } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { innermostMcid } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";

/**
 * Wrap the blocks the runs' text belongs to in a new `type`, such as a table
 * of contents (EditorDocument.groupBlocks). The runs' MCIDs are read when
 * applied, so this can follow commands in the same step that tag or retag
 * the text. Only the tree changes, so the page is never regenerated.
 */
export class GroupBlocksCommand implements Command {
  readonly type = "group-blocks";
  private readonly groupType: BlockGroupType;
  private readonly runs: readonly { pageIndex: number; runId: string }[];
  private key: string | null = null;

  constructor(opts: {
    type: BlockGroupType;
    runs: readonly { pageIndex: number; runId: string }[];
  }) {
    this.groupType = opts.type;
    this.runs = opts.runs;
  }

  apply(doc: EditorDocument): void {
    const members = this.runs.flatMap(({ pageIndex, runId }) => {
      const run = doc.page(pageIndex).findRun(runId);
      const mcid = run ? innermostMcid(run.tagMarks) : null;
      return mcid === null ? [] : [{ pageIndex, mcid }];
    });
    if (members.length < this.runs.length) {
      throw new RolledBackError(cannotGroup());
    }
    try {
      this.key = doc.groupBlocks(this.groupType, members);
    } catch {
      throw new RolledBackError(cannotGroup());
    }
  }

  revert(doc: EditorDocument): void {
    if (this.key === null) return;
    doc.ungroup(this.key);
    this.key = null;
  }
}

function cannotGroup(): Error {
  return new Error(
    i18n.t(
      "pdfTextEditor.inspector.accessibility.cannotGroup",
      "These blocks can't be grouped.",
    ),
  );
}
