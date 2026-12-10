import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { CaptionHolder } from "@editor/tools/pdfTextEditor/model/PageStructure";
import type { StructureType } from "@editor/tools/pdfTextEditor/model/structureTypes";
import { innermostMcid } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";

/**
 * Make the block run `runId`'s text belongs to the caption of the Figure or
 * Table holding the content `holder` marks (EditorDocument.setCaption). The
 * run's MCID is read when applied, so this can follow a command in the same
 * step that tags the text. Like a retag, only the tree changes, so the page
 * is never regenerated.
 */
export class SetCaptionCommand implements Command {
  readonly type = "set-caption";
  private readonly pageIndex: number;
  private readonly runId: string;
  private readonly holder: CaptionHolder;
  private applied:
    | {
        mcid: number;
        previous: { type: StructureType | null; entry: CaptionHolder | null };
      }
    | undefined;

  constructor(opts: {
    pageIndex: number;
    runId: string;
    holder: CaptionHolder;
  }) {
    this.pageIndex = opts.pageIndex;
    this.runId = opts.runId;
    this.holder = opts.holder;
  }

  apply(doc: EditorDocument): void {
    const run = doc.page(this.pageIndex).findRun(this.runId);
    const mcid = run ? innermostMcid(run.tagMarks) : null;
    if (mcid === null) throw new RolledBackError(cannotCaption());
    const previous = {
      type: doc.structure(this.pageIndex).block(mcid)?.type ?? null,
      entry: doc.captionEntry(this.pageIndex, mcid),
    };
    try {
      doc.setCaption(this.pageIndex, mcid, this.holder);
    } catch {
      throw new RolledBackError(cannotCaption());
    }
    this.applied = { mcid, previous };
    doc.page(this.pageIndex).bumpRevision();
  }

  revert(doc: EditorDocument): void {
    if (!this.applied) return;
    const { mcid, previous } = this.applied;
    // The entry first: a retag back to Caption needs it.
    doc.setCaptionEntry(this.pageIndex, mcid, previous.entry);
    doc.setRetag(this.pageIndex, mcid, previous.type);
    this.applied = undefined;
    doc.page(this.pageIndex).bumpRevision();
  }
}

function cannotCaption(): Error {
  return new Error(
    i18n.t(
      "pdfTextEditor.inspector.accessibility.cannotCaption",
      "This text can't be made a caption.",
    ),
  );
}
