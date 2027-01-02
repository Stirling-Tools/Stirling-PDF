import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { useConvertToPdf } from "@editor/hooks/useConvertToPdf";
import type { FileId } from "@editor/types/file";
import { isNonPdfImage } from "@editor/utils/fileUtils";

/** Opens Convert for an image the editor refused, the step it needs first. */
export function ConvertImageButton({
  file,
  fileId,
}: {
  file: File | null | undefined;
  fileId: FileId | null;
}) {
  const { t } = useTranslation();
  const convert = useConvertToPdf(file, fileId);
  if (!isNonPdfImage(file) || !convert.available) return null;
  return (
    <Button
      size="sm"
      variant="secondary"
      leftSection={<Icon name="file-pdf" />}
      onClick={convert.open}
      data-testid="pdf-editor-convert-image"
    >
      {t("viewer.nonPdf.convertToPdf", "Convert to PDF")}
    </Button>
  );
}
