import { BaseParameters } from "@editor/types/parameters";
import {
  useBaseParameters,
  BaseParametersHook,
} from "@editor/hooks/tools/shared/useBaseParameters";
import type { ToolDefaultsContext } from "@editor/hooks/tools/shared/toolOperationTypes";
import { ocrLanguagesQuery } from "@editor/hooks/tools/ocr/ocrLanguages";

export interface OCRParameters extends BaseParameters {
  languages: string[];
  ocrType: string;
  ocrRenderType: string;
  additionalOptions: string[];
}

export type OCRParametersHook = BaseParametersHook<OCRParameters>;

export const defaultParameters: OCRParameters = {
  languages: [],
  ocrType: "skip-text",
  ocrRenderType: "hocr",
  additionalOptions: [],
};

export function setAdditionalOption(
  options: string[],
  option: string,
  enabled: boolean,
): string[] {
  const others = options.filter((existing) => existing !== option);
  return enabled ? [...others, option] : others;
}

/** Whether these parameters are complete enough to run. Shared by the tool's settings
 * hook and its operationConfig, so the editor and the pipeline builder agree. */
export function validateOCRParameters(params: OCRParameters): boolean {
  // At minimum, we need at least one language selected
  return params.languages.length > 0;
}

/** The server's language matching the UI language, which LanguagePicker also applies on mount. */
export async function resolveOCRDefaultParameters({
  language,
  queryClient,
}: ToolDefaultsContext): Promise<Partial<OCRParameters>> {
  const languages = await queryClient.ensureQueryData(ocrLanguagesQuery());
  const { getAutoOcrLanguage } = await import("@editor/utils/languageMapping");
  const match = getAutoOcrLanguage(language).find((code) =>
    languages.includes(code),
  );
  return match ? { languages: [match] } : {};
}

export const useOCRParameters = (): OCRParametersHook => {
  return useBaseParameters({
    defaultParameters,
    endpointName: "ocr-pdf",
    validateFn: validateOCRParameters,
  });
};
