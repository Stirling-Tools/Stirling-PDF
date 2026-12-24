import i18n from "i18next";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";

/** Read a page's units in a new order (EditorDocument.setReadingOrder). */
export class SetReadingOrderCommand implements Command {
  readonly type = "set-reading-order";
  private previous: readonly string[] | null | undefined;

  constructor(
    private readonly pageIndex: number,
    private readonly keys: readonly string[],
  ) {}

  apply(doc: EditorDocument): void {
    if (this.previous === undefined) {
      this.previous = doc.sessionReadingOrder(this.pageIndex);
    }
    doc.setReadingOrder(this.pageIndex, this.keys);
  }

  revert(doc: EditorDocument): void {
    if (this.previous !== undefined) {
      doc.setReadingOrder(this.pageIndex, this.previous);
    }
  }

  describe(): string {
    return i18n.t(
      "pdfTextEditor.commands.readingOrder",
      "Change reading order",
    );
  }
}
