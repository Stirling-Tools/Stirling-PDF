import {
  useBaseParameters,
  BaseParametersHook,
} from "@editor/hooks/tools/shared/useBaseParameters";

export interface ValidateSignatureParameters {
  certFile: File | null;
  password: string;
}

export const defaultParameters: ValidateSignatureParameters = {
  certFile: null,
  password: "",
};

export type ValidateSignatureParametersHook =
  BaseParametersHook<ValidateSignatureParameters>;

export const useValidateSignatureParameters =
  (): ValidateSignatureParametersHook => {
    return useBaseParameters({
      defaultParameters,
      endpointName: "validate-signature",
    });
  };
