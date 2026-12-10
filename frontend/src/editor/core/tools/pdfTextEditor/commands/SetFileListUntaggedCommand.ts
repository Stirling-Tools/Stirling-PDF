import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type {
  BlockRetag,
  EditorDocument,
} from "@editor/tools/pdfTextEditor/model/EditorDocument";

/**
 * Untag the file's list `key`, which the save replaces with paragraphs, or
 * with `untagged` false put it back (EditorDocument.setFileListUntagged).
 * Only the tree changes, so the page is never regenerated.
 */
export class SetFileListUntaggedCommand implements Command {
  readonly type = "set-file-list-untagged";
  private readonly key: string;
  private readonly untagged: boolean;
  private dropped: ReadonlyMap<string, BlockRetag> = new Map();

  constructor(opts: { key: string; untagged: boolean }) {
    this.key = opts.key;
    this.untagged = opts.untagged;
  }

  apply(doc: EditorDocument): void {
    try {
      this.dropped = doc.setFileListUntagged(this.key, this.untagged);
    } catch (err) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.review.list.cannotEdit",
            "This list's tags can't be changed.",
          ),
          { cause: err },
        ),
      );
    }
  }

  revert(doc: EditorDocument): void {
    doc.setFileListUntagged(this.key, !this.untagged);
    doc.restoreRetags(this.dropped);
  }
}
