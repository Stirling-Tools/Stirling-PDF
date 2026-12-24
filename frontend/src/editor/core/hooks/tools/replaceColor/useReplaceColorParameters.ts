import { BaseParameters } from "@editor/types/parameters";
import {
  useBaseParameters,
  BaseParametersHook,
} from "@editor/hooks/tools/shared/useBaseParameters";

export interface ReplaceColorParameters extends BaseParameters {
  replaceAndInvertOption:
    | "HIGH_CONTRAST_COLOR"
    | "CUSTOM_COLOR"
    | "FULL_INVERSION"
    | "COLOR_SPACE_CONVERSION";
  highContrastColorCombination:
    | "WHITE_TEXT_ON_BLACK"
    | "BLACK_TEXT_ON_WHITE"
    | "YELLOW_TEXT_ON_BLACK"
    | "GREEN_TEXT_ON_BLACK";
  textColor: string;
  backGroundColor: string;
}

export const defaultParameters: ReplaceColorParameters = {
  replaceAndInvertOption: "HIGH_CONTRAST_COLOR",
  highContrastColorCombination: "WHITE_TEXT_ON_BLACK",
  textColor: "#000000",
  backGroundColor: "#ffffff",
};

export type ReplaceColorParametersHook =
  BaseParametersHook<ReplaceColorParameters>;

/** Whether these parameters are complete enough to run. Shared by the tool's settings
 * hook and its operationConfig, so the editor and the pipeline builder agree. */
export function validateReplaceColorParameters(
  _params: ReplaceColorParameters,
): boolean {
  // All parameters are always valid as they have defaults
  return true;
}

/** CMYK conversion needs Ghostscript on the server, so it has an endpoint key of its own. */
export function replaceColorEndpointName(
  params: ReplaceColorParameters,
): string {
  return params.replaceAndInvertOption === "COLOR_SPACE_CONVERSION"
    ? "replace-invert-cmyk"
    : "replace-invert-pdf";
}

export const useReplaceColorParameters = (): ReplaceColorParametersHook => {
  return useBaseParameters({
    defaultParameters,
    endpointName: replaceColorEndpointName,
    validateFn: validateReplaceColorParameters,
  });
};
