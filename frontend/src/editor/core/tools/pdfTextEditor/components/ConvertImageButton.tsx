import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import {
  useToolWorkflowActions,
  useToolWorkflowData,
} from "@editor/contexts/ToolWorkflowContext";
import { detectNonPdfFileType, isPdfFile } from "@editor/utils/fileUtils";

/** Opens Convert for an image the editor refused, the step it needs first. */
export function ConvertImageButton({
  file,
}: {
  file: File | null | undefined;
}) {
  const { t } = useTranslation();
  const { handleToolSelect } = useToolWorkflowActions();
  const { toolAvailability } = useToolWorkflowData();
  if (
    !file ||
    isPdfFile(file) ||
    detectNonPdfFileType(file) !== "image" ||
    toolAvailability["convert"]?.available !== true
  ) {
    return null;
  }
  return (
    <Button
      size="sm"
      variant="secondary"
      leftSection={<Icon name="file-pdf" />}
      onClick={() => handleToolSelect("convert")}
      data-testid="pdf-editor-convert-image"
    >
      {t("viewer.nonPdf.convertToPdf", "Convert to PDF")}
    </Button>
  );
}
