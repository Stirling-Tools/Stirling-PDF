import {
  useState,
  useCallback,
  useEffect,
  Dispatch,
  SetStateAction,
} from "react";
import {
  acceptedSettings,
  claimToolSettings,
  subscribeToToolSettings,
} from "@editor/hooks/tools/shared/toolParameterPresets";

export interface BaseParametersHook<T> {
  parameters: T;
  setParameters: Dispatch<SetStateAction<T>>;
  updateParameter: <K extends keyof T>(parameter: K, value: T[K]) => void;
  resetParameters: () => void;
  validateParameters: () => boolean;
  getEndpointName: () => string;
}

export interface BaseParametersConfig<T> {
  defaultParameters: T;
  endpointName: string | ((params: T) => string);
  validateFn?: (params: T) => boolean;
}

export function useBaseParameters<T>(
  config: BaseParametersConfig<T>,
): BaseParametersHook<T> {
  const [parameters, setParameters] = useState<T>(config.defaultParameters);

  const settingsKey =
    typeof config.endpointName === "string"
      ? config.endpointName
      : config.endpointName(config.defaultParameters);
  useEffect(() => {
    const applyOffered = () => {
      const offer = claimToolSettings(settingsKey);
      if (!offer) return;
      const accepted = acceptedSettings(
        config.defaultParameters as object,
        offer.settings,
      );
      setParameters((prev) => ({ ...prev, ...accepted }));
      offer.settle(Object.keys(accepted));
    };
    applyOffered();
    return subscribeToToolSettings(applyOffered);
  }, [settingsKey, config.defaultParameters]);

  const updateParameter = useCallback(
    <K extends keyof T>(parameter: K, value: T[K]) => {
      setParameters((prev) => ({
        ...prev,
        [parameter]: value,
      }));
    },
    [],
  );

  const resetParameters = useCallback(() => {
    setParameters(config.defaultParameters);
  }, [config.defaultParameters]);

  const validateParameters = useCallback(() => {
    return config.validateFn ? config.validateFn(parameters) : true;
  }, [parameters, config.validateFn]);

  const getEndpointName = useCallback(() => {
    const { endpointName } = config;
    if (typeof endpointName === "string") {
      return endpointName;
    }
    return endpointName(parameters);
  }, [config.endpointName, parameters]);

  return {
    parameters,
    setParameters,
    updateParameter,
    resetParameters,
    validateParameters,
    getEndpointName,
  };
}
