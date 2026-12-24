import i18n from "i18next";
import { useTranslation } from "react-i18next";
import {
  useToolOperation,
  defineSingleFileTool,
} from "@editor/hooks/tools/shared/useToolOperation";
import {
  objectToFormData,
  type ToolApiParams,
  type ToolEndpoint,
} from "@editor/hooks/tools/shared/toolApiMapping";
import { createStandardErrorHandler } from "@editor/utils/toolErrorHandler";
import { ensureLocalPdfAccess } from "@editor/services/pdfAccessService";
import {
  AddPageNumbersParameters,
  BACKEND_INT_MAX,
  BATES_MAX_DIGITS,
  defaultParameters,
  pageNumberPadding,
  pageNumberText,
  validateAddPageNumbersParameters,
} from "@editor/components/tools/addPageNumbers/useAddPageNumbersParameters";

const ENDPOINT = "/api/v1/misc/add-page-numbers" satisfies ToolEndpoint;
type AddPageNumbersApiParams = ToolApiParams[typeof ENDPOINT];

// The UI labels fonts capitalized while the backend model uses lowercase; these
// maps translate between them so both mappers type-check without casting.
const FONT_TYPE_TO_API = {
  Times: "times",
  Helvetica: "helvetica",
  Courier: "courier",
} as const satisfies Record<
  AddPageNumbersParameters["fontType"],
  AddPageNumbersApiParams["fontType"]
>;
const FONT_TYPE_FROM_API = {
  times: "Times",
  helvetica: "Helvetica",
  courier: "Courier",
} as const satisfies Record<
  AddPageNumbersApiParams["fontType"],
  AddPageNumbersParameters["fontType"]
>;

// Convert the tool's UI parameters into the add-page-numbers request body. The
// return type is the generated backend model, so a spec change that renames or
// drops a field breaks the build here.
export const addPageNumbersToApiParams = (
  parameters: AddPageNumbersParameters,
): AddPageNumbersApiParams => ({
  customMargin: parameters.customMargin,
  position: parameters.position,
  fontSize: parameters.fontSize,
  fontType: FONT_TYPE_TO_API[parameters.fontType],
  startingNumber: parameters.startingNumber,
  numberFormat: parameters.numberFormat,
  pagesToNumber:
    parameters.numberingStyle === "bates" ? "" : parameters.pagesToNumber,
  customText: pageNumberText(parameters),
  zeroPad: pageNumberPadding(parameters),
});

// The saved request has no style field, so a step whose text is one {n} between
// fixed text, padded, on every page reopens as Bates. A page-number step of the
// same shape reopens as Bates too and still sends the same request.
const batesFromApiParams = (
  apiParams: AddPageNumbersApiParams,
): Partial<AddPageNumbersParameters> | null => {
  const parts = (apiParams.customText ?? "").split("{n}");
  const digits = apiParams.zeroPad ?? 0;
  if (
    parts.length !== 2 ||
    parts.some(
      (part) => part.includes("{total}") || part.includes("{filename}"),
    ) ||
    (apiParams.numberFormat ?? "numeric") !== "numeric" ||
    !Number.isInteger(digits) ||
    digits < 1 ||
    digits > BATES_MAX_DIGITS ||
    (apiParams.pagesToNumber ?? "").trim() !== ""
  ) {
    return null;
  }
  return {
    numberingStyle: "bates",
    batesPrefix: parts[0],
    batesSuffix: parts[1],
    batesDigits: digits,
    customText: defaultParameters.customText,
    zeroPad: defaultParameters.zeroPad,
    pagesToNumber: defaultParameters.pagesToNumber,
  };
};

// Reconstruct the tool's UI parameters from an add-page-numbers request body,
// so a stored or AI-authored step can be re-rendered in the settings UI.
export const addPageNumbersFromApiParams = (
  apiParams: AddPageNumbersApiParams,
): Partial<AddPageNumbersParameters> => ({
  customMargin: apiParams.customMargin,
  position: apiParams.position,
  fontSize: apiParams.fontSize,
  fontType: FONT_TYPE_FROM_API[apiParams.fontType],
  startingNumber: apiParams.startingNumber,
  numberFormat: apiParams.numberFormat ?? "numeric",
  pagesToNumber: apiParams.pagesToNumber,
  customText: apiParams.customText,
  zeroPad: apiParams.zeroPad,
  ...batesFromApiParams(apiParams),
});

// Bates numbers every page and carries on across the batch, so each file starts
// one past the last page of the file before it. Every file is counted, the last
// included, because the backend's page counter is a Java int and wraps silently.
export const addPageNumbersParamsPerFile = async (
  parameters: AddPageNumbersParameters,
  files: File[],
): Promise<AddPageNumbersParameters[]> => {
  if (parameters.numberingStyle !== "bates") {
    return files.map(() => parameters);
  }
  const perFile: AddPageNumbersParameters[] = [];
  let startingNumber = parameters.startingNumber;
  for (const file of files) {
    const { pageCount } = await ensureLocalPdfAccess(file);
    if (!(pageCount > 0)) {
      throw new Error(
        i18n.t(
          "addPageNumbers.error.pageCount",
          "Couldn't count the pages of {{name}}.",
          { name: file.name },
        ),
      );
    }
    if (startingNumber + pageCount - 1 > BACKEND_INT_MAX) {
      throw new Error(
        i18n.t(
          "addPageNumbers.error.batesLimit",
          "Bates numbers can't go past {{max}}. Choose a lower start number.",
          { max: BACKEND_INT_MAX },
        ),
      );
    }
    perFile.push({ ...parameters, startingNumber });
    startingNumber += pageCount;
  }
  return perFile;
};

export const buildAddPageNumbersFormData = (
  parameters: AddPageNumbersParameters,
  file: File,
): FormData =>
  objectToFormData(addPageNumbersToApiParams(parameters), { fileInput: file });

export const addPageNumbersOperationConfig = defineSingleFileTool({
  validateParams: validateAddPageNumbersParameters,
  buildFormData: buildAddPageNumbersFormData,
  paramsPerFile: addPageNumbersParamsPerFile,
  // A Bates set with a gap would have to be renumbered by hand.
  allOrNothing: (parameters) => parameters.numberingStyle === "bates",
  toApiParams: addPageNumbersToApiParams,
  fromApiParams: addPageNumbersFromApiParams,
  operationType: "addPageNumbers",
  endpoint: ENDPOINT,
  defaultParameters,
});

export const useAddPageNumbersOperation = () => {
  const { t } = useTranslation();

  return useToolOperation<AddPageNumbersParameters>({
    ...addPageNumbersOperationConfig,
    getErrorMessage: createStandardErrorHandler(
      t(
        "addPageNumbers.error.failed",
        "An error occurred while adding page numbers to the PDF.",
      ),
    ),
  });
};
