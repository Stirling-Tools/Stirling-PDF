import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";

/** Have every page tab through its annotations in structure order (EditorDocument.setStructureTabOrder). */
export class SetStructureTabOrderCommand implements Command {
  readonly type = "set-structure-tab-order";
  private previous: boolean | null = null;

  apply(doc: EditorDocument): void {
    if (!doc.canSetStructureTabOrder()) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.commands.tabOrderLocked",
            "This file's tab order can't be changed.",
          ),
        ),
      );
    }
    this.previous ??= doc.structureTabOrderChanged();
    doc.setStructureTabOrder(true);
  }

  revert(doc: EditorDocument): void {
    if (this.previous !== null) doc.setStructureTabOrder(this.previous);
  }

  describe(): string {
    return i18n.t(
      "pdfTextEditor.commands.structureTabOrder",
      "Make the tab order follow the tags",
    );
  }
}
