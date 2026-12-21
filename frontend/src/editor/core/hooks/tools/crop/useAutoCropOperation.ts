import { useTranslation } from "react-i18next";
import {
  useToolOperation,
  defineCustomTool,
  CustomProcessorResult,
} from "@editor/hooks/tools/shared/useToolOperation";
import { createStandardErrorHandler } from "@editor/utils/toolErrorHandler";
import {
  autoCropPdfFile,
  DEFAULT_AUTO_CROP_OPTIONS,
  type AutoCropOptions,
} from "@editor/services/autoCropService";

/**
 * Runs in the browser: the page analysis is pdf.js and the crop box is set
 * with PDFium, so nothing is uploaded. Each file comes back as a new version
 * with every page cropped to its content.
 */
export const autoCropOperationConfig = defineCustomTool<AutoCropOptions>({
  operationType: "crop",
  defaultParameters: DEFAULT_AUTO_CROP_OPTIONS,
  customProcessor: async (
    options: AutoCropOptions,
    files: File[],
  ): Promise<CustomProcessorResult> => {
    const outputs: File[] = [];
    for (const file of files)
      outputs.push(await autoCropPdfFile(file, options));
    return { files: outputs, succeededInputs: files };
  },
});

export const useAutoCropOperation = () => {
  const { t } = useTranslation();
  return useToolOperation<AutoCropOptions>({
    ...autoCropOperationConfig,
    getErrorMessage: createStandardErrorHandler(
      t("crop.autoCropAll.failed", "Auto crop couldn't read this PDF."),
    ),
  });
};
