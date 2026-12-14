import { useTranslation } from "react-i18next";
import { StructureOrText } from "@editor/tools/pdfTextEditor/components/review/TableQuestion";
import type { ContentsControl } from "@editor/tools/pdfTextEditor/hooks/useContentsAccessibility";

/** The table of contents the selected text is in: tag the lines laid out as one, or untag it. */
export function ContentsQuestion({ control }: { control: ContentsControl }) {
  const { t } = useTranslation();
  return (
    <StructureOrText
      label={t("pdfTextEditor.review.contents.asContents", {
        count: control.entries,
        defaultValue_one: "Table of contents ({{count}} entry)",
        defaultValue_other: "Table of contents ({{count}} entries)",
      })}
      tagged={control.kind === "tagged"}
      onStructure={control.kind === "untagged" ? control.onTag : null}
      onText={control.kind === "tagged" ? control.onUntag : null}
      testId="pdf-editor-quick-tag-contents"
    />
  );
}
