import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { CaptionHolder } from "@editor/tools/pdfTextEditor/model/PageStructure";
import type { StructureType } from "@editor/tools/pdfTextEditor/model/structureTypes";

/**
 * Make the block the text `mcid` marks the caption of the Figure or Table
 * holding the content `holder` marks (EditorDocument.setCaption). Like a
 * retag, only the tree changes, so the page is never regenerated.
 */
export class SetCaptionCommand implements Command {
  readonly type = "set-caption";
  private readonly pageIndex: number;
  private readonly mcid: number;
  private readonly holder: CaptionHolder;
  private previous:
    | { type: StructureType | null; holder: CaptionHolder | null }
    | undefined;

  constructor(opts: {
    pageIndex: number;
    mcid: number;
    holder: CaptionHolder;
  }) {
    this.pageIndex = opts.pageIndex;
    this.mcid = opts.mcid;
    this.holder = opts.holder;
  }

  apply(doc: EditorDocument): void {
    const previous = {
      type: doc.structure(this.pageIndex).block(this.mcid)?.type ?? null,
      holder: doc.captionOf(this.pageIndex, this.mcid),
    };
    try {
      doc.setCaption(this.pageIndex, this.mcid, this.holder);
    } catch {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.inspector.accessibility.cannotCaption",
            "This text can't be made a caption.",
          ),
        ),
      );
    }
    this.previous ??= previous;
    doc.page(this.pageIndex).bumpRevision();
  }

  revert(doc: EditorDocument): void {
    if (!this.previous) return;
    const { type, holder } = this.previous;
    if (holder) doc.setCaption(this.pageIndex, this.mcid, holder);
    else doc.setRetag(this.pageIndex, this.mcid, type);
    doc.page(this.pageIndex).bumpRevision();
  }
}
