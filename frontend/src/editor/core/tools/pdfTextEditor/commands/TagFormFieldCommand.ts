import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { WidgetAnnotation } from "@editor/tools/pdfTextEditor/model/WidgetAnnotation";
import { fieldLabel } from "@editor/tools/pdfTextEditor/util/formLabel";

/**
 * Give form field widget `annotation` a Form element of its own, named
 * `tooltip` when given. Otherwise a field with no /TU is named by the
 * widget's label (fieldLabel), where it has one and the field has no other
 * widget: one radio button's label does not name its group. The page must
 * already be read.
 */
export class TagFormFieldCommand implements Command {
  readonly type = "tag-form-field";
  private readonly pageIndex: number;
  private readonly annotation: number;
  private readonly tooltip: string | undefined;
  /** Found on first apply, so a redo names the field the same. */
  private label: string | null | undefined;
  /** The /TU this command replaced; undefined when it names nothing. */
  private previous: string | null | undefined;

  constructor(opts: {
    pageIndex: number;
    annotation: number;
    tooltip?: string;
  }) {
    this.pageIndex = opts.pageIndex;
    this.annotation = opts.annotation;
    this.tooltip = opts.tooltip;
  }

  apply(doc: EditorDocument): void {
    const fields = doc.structure(this.pageIndex).formFields;
    const widget = taggableFormFields(doc, this.pageIndex).find(
      (w) => w.annotation === this.annotation,
    );
    if (!widget) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.inspector.accessibility.cannotTagFormField",
            "This form field can't be tagged.",
          ),
        ),
      );
    }
    if (this.label === undefined) {
      this.label =
        this.tooltip ??
        (widget.fieldShared
          ? null
          : (fieldLabel(doc.page(this.pageIndex), widget)?.text ?? null));
    }
    fields.setTagged(this.annotation, true);
    const current = fields.tooltip(this.annotation);
    const names =
      this.label !== null &&
      (this.tooltip !== undefined ? current !== this.label : current === null);
    this.previous = names ? current : undefined;
    if (names) fields.setTooltip(this.annotation, this.label);
    doc.page(this.pageIndex).bumpRevision();
  }

  revert(doc: EditorDocument): void {
    const fields = doc.structure(this.pageIndex).formFields;
    if (this.previous !== undefined) {
      fields.setTooltip(this.annotation, this.previous);
    }
    fields.setTagged(this.annotation, false);
    doc.page(this.pageIndex).bumpRevision();
  }

  describe(): string {
    return i18n.t("pdfTextEditor.commands.tagFormField", "Tag form field");
  }
}

/** The page's form fields TagFormFieldCommand can tag: those no element holds, on a page whose save can write them. */
export function taggableFormFields(
  doc: EditorDocument,
  pageIndex: number,
): WidgetAnnotation[] {
  const structure = doc.structure(pageIndex);
  if (structure.readOnly) return [];
  const fields = structure.formFields;
  return fields.all().filter((w) => !fields.held(w.annotation));
}
