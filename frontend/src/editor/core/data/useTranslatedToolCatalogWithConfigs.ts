import { useMemo } from "react";
import {
  useTranslatedToolCatalog as useBaseToolCatalog,
  withToolOperationConfigs,
  type TranslatedToolCatalog,
} from "@editor/data/useTranslatedToolRegistry";
import { TOOL_OPERATION_CONFIGS } from "@editor/data/toolOperationConfigs";

export type { TranslatedToolCatalog };

/** Tool catalog with the operation configs attached, for callers that resolve endpoints or steps. */
export function useTranslatedToolCatalog(): TranslatedToolCatalog {
  const catalog = useBaseToolCatalog();
  return useMemo(
    () => withToolOperationConfigs(catalog, TOOL_OPERATION_CONFIGS),
    [catalog],
  );
}
