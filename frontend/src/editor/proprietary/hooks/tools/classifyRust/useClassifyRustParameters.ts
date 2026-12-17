import { BaseParameters } from "@editor/types/parameters";
import {
  useBaseParameters,
  BaseParametersHook,
} from "@editor/hooks/tools/shared/useBaseParameters";

export interface ClassifyRustParameters extends BaseParameters {}

export const defaultParameters: ClassifyRustParameters = {};

export type ClassifyRustParametersHook =
  BaseParametersHook<ClassifyRustParameters>;

export const useClassifyRustParameters = (): ClassifyRustParametersHook =>
  useBaseParameters<ClassifyRustParameters>({
    defaultParameters,
    // The browser classifiers still run when the server's endpoint is off; the
    // server's column then shows no verdicts.
    endpointName: "",
  });
