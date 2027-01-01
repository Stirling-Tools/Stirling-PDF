import { BaseParameters } from "@editor/types/parameters";
import {
  BaseParametersHook,
  useBaseParameters,
} from "@editor/hooks/tools/shared/useBaseParameters";

export interface MergeParameters extends BaseParameters {
  removeDigitalSignature: boolean;
  generateBookmarks: boolean;
  generateTableOfContentsPage: boolean;
  interleave: boolean;
  reverseEvenFiles: boolean;
}

export const defaultParameters: MergeParameters = {
  removeDigitalSignature: false,
  generateBookmarks: false,
  generateTableOfContentsPage: false,
  interleave: false,
  reverseEvenFiles: false,
};

export type MergeParametersHook = BaseParametersHook<MergeParameters>;

export const useMergeParameters = (): MergeParametersHook => {
  return useBaseParameters({
    defaultParameters,
    endpointName: "merge-pdfs",
  });
};
