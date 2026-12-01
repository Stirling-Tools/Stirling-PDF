import { BaseParameters } from "@editor/types/parameters";
import {
  useBaseParameters,
  type BaseParametersHook,
} from "@editor/hooks/tools/shared/useBaseParameters";

/**
 * Bates numbering is the same request with a fixed text, prefix + number + suffix,
 * every page numbered, and the number carrying on across the selected files.
 */
export type PageNumberingStyle = "pageNumbers" | "bates";

export const BATES_DEFAULT_DIGITS = 6;
/** The backend reads startingNumber and zeroPad as Java ints. */
export const BACKEND_INT_MAX = 2_147_483_647;
export const BATES_MAX_DIGITS = 15;

/** Hex colors offered as one-click swatches; these values are stamped into the PDF, not theme colors. */
export const PAGE_NUMBER_COLOR_SWATCHES = ["#000000", "#C00000", "#0033CC"]; // theme-allow-color stamped into the PDF, not app chrome
export const DEFAULT_PAGE_NUMBER_COLOR = PAGE_NUMBER_COLOR_SWATCHES[0];

export interface AddPageNumbersParameters extends BaseParameters {
  numberingStyle: PageNumberingStyle;
  batesPrefix: string;
  batesSuffix: string;
  /** Bates keeps its own width so switching back leaves page numbers unpadded. */
  batesDigits: number;
  customMargin: "small" | "medium" | "large" | "x-large";
  position: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  fontSize: number;
  fontType: "Times" | "Helvetica" | "Courier";
  fontColor: string;
  startingNumber: number;
  pagesToNumber: string;
  customText: string;
  // Number of digits to zero-pad page numbers to. 0 = no padding.
  zeroPad: number;
}

export const defaultParameters: AddPageNumbersParameters = {
  numberingStyle: "pageNumbers",
  batesPrefix: "",
  batesSuffix: "",
  batesDigits: BATES_DEFAULT_DIGITS,
  customMargin: "medium",
  position: 8, // Default to bottom center like the original HTML
  fontSize: 12,
  fontType: "Times",
  fontColor: DEFAULT_PAGE_NUMBER_COLOR,
  startingNumber: 1,
  pagesToNumber: "",
  customText: "",
  zeroPad: 0,
};

export type AddPageNumbersParametersHook =
  BaseParametersHook<AddPageNumbersParameters>;

export function validateAddPageNumbersParameters(
  params: AddPageNumbersParameters,
): boolean {
  if (params.fontSize <= 0) return false;
  if (
    !Number.isInteger(params.startingNumber) ||
    params.startingNumber <= 0 ||
    params.startingNumber > BACKEND_INT_MAX
  ) {
    return false;
  }
  if (params.numberingStyle !== "bates") {
    return Number.isInteger(params.zeroPad);
  }
  return (
    Number.isInteger(params.batesDigits) &&
    params.batesDigits >= 1 &&
    params.batesDigits <= BATES_MAX_DIGITS
  );
}

/** The text each page gets, with the variables still in it. */
export function pageNumberText(params: AddPageNumbersParameters): string {
  return params.numberingStyle === "bates"
    ? `${params.batesPrefix}{n}${params.batesSuffix}`
    : params.customText;
}

/** How many digits each number is zero-padded to; 0 means none. */
export function pageNumberPadding(params: AddPageNumbersParameters): number {
  return params.numberingStyle === "bates"
    ? params.batesDigits
    : params.zeroPad;
}

export const useAddPageNumbersParameters = (): AddPageNumbersParametersHook => {
  return useBaseParameters<AddPageNumbersParameters>({
    defaultParameters,
    endpointName: "add-page-numbers",
    validateFn: validateAddPageNumbersParameters,
  });
};
