import { useTranslation } from "react-i18next";
import { StructureOrText } from "@editor/tools/pdfTextEditor/components/review/TableQuestion";
import type { ListControl } from "@editor/tools/pdfTextEditor/hooks/useListAccessibility";

/** The list the selected text is in: tag the lines laid out as one, or untag it. */
export function ListQuestion({ control }: { control: ListControl }) {
  const { t } = useTranslation();
  return (
    <StructureOrText
      label={t("pdfTextEditor.review.list.asList", {
        count: control.items,
        defaultValue_one: "List ({{count}} item)",
        defaultValue_other: "List ({{count}} items)",
      })}
      tagged={control.kind === "tagged"}
      onStructure={control.kind === "untagged" ? control.onTag : null}
      onText={control.kind === "tagged" ? control.onUntag : null}
      testId="pdf-editor-quick-tag-list"
    />
  );
}
