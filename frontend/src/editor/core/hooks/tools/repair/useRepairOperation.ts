import { useTranslation } from "react-i18next";
import {
  useToolOperation,
  defineSingleFileTool,
} from "@editor/hooks/tools/shared/useToolOperation";
import {
  fileOnlyMapping,
  objectToFormData,
} from "@editor/hooks/tools/shared/toolApiMapping";
import { createStandardErrorHandler } from "@editor/utils/toolErrorHandler";
import {
  RepairParameters,
  defaultParameters,
} from "@editor/hooks/tools/repair/useRepairParameters";
import { REPAIR_ENDPOINT } from "@editor/constants/toolEndpoints";

// The tool sends only the file; the endpoint's password is for the unlock prompt's repair of damaged protected files.
const { toApiParams, fromApiParams } = fileOnlyMapping();

export const buildRepairFormData = (
  _parameters: RepairParameters,
  file: File,
): FormData => objectToFormData(toApiParams(), { fileInput: file });

// Static configuration object
export const repairOperationConfig = defineSingleFileTool({
  buildFormData: buildRepairFormData,
  toApiParams,
  fromApiParams,
  operationType: "repair",
  endpoint: REPAIR_ENDPOINT,
  defaultParameters,
});

export const useRepairOperation = () => {
  const { t } = useTranslation();

  return useToolOperation<RepairParameters>({
    ...repairOperationConfig,
    getErrorMessage: createStandardErrorHandler(
      t("repair.error.failed", "An error occurred while repairing the PDF."),
    ),
  });
};
