import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";

/** Title the document and have readers show the title in place of the file name (EditorDocument.setDocumentTitle). */
export class SetDocumentTitleCommand implements Command {
  readonly type = "set-document-title";
  private captured = false;
  private previous: string | undefined;

  constructor(private readonly title: string) {}

  apply(doc: EditorDocument): void {
    if (!doc.canSetDocumentTitle()) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.commands.documentTitleLocked",
            "This file's title can't be changed.",
          ),
        ),
      );
    }
    if (!this.captured) {
      this.previous = doc.documentTitleEdit();
      this.captured = true;
    }
    doc.setDocumentTitle(this.title);
  }

  revert(doc: EditorDocument): void {
    if (this.captured) doc.setDocumentTitle(this.previous);
  }

  describe(): string {
    return i18n.t("pdfTextEditor.commands.setDocumentTitle", "Set the title");
  }
}
