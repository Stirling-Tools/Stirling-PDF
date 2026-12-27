import { useMemo } from "react";
import {
  useTranslatedToolCatalog as useCoreCatalog,
  type TranslatedToolCatalog,
} from "@editor-core/data/useTranslatedToolRegistry";
import { useLocalProcessingOnly } from "@editor/hooks/useLocalProcessingOnly";
import { useOfflineLicensed } from "@editor/hooks/useOfflineLicensed";
import { useMultipleEndpointsEnabled } from "@editor/hooks/useEndpointConfig";
import { isOffDeviceEndpointName } from "@editor/services/documentPrivacyService";
import type { ToolRegistryEntry } from "@editor/data/toolsTaxonomy";

export type { TranslatedToolCatalog } from "@editor-core/data/useTranslatedToolRegistry";

/** Hide server-only tools from every catalogue consumer, including search and favourites. */
export function useTranslatedToolCatalog(): TranslatedToolCatalog {
  const catalog = useCoreCatalog();
  const localOnly = useLocalProcessingOnly();
  const offlineLicensed = useOfflineLicensed();
  const endpoints = useMemo(
    () =>
      localOnly
        ? [
            ...new Set(
              Object.values(catalog.allTools).flatMap(
                (tool) => tool.endpoints ?? [],
              ),
            ),
          ]
        : [],
    [catalog, localOnly],
  );
  const { endpointStatus } = useMultipleEndpointsEnabled(endpoints);
  return useMemo(() => {
    if (!localOnly && !offlineLicensed) return catalog;
    // On a licence alone only the tools that need a server go; the policy also
    // drops whatever this device cannot run.
    const usable = (endpoint: string) =>
      localOnly
        ? endpointStatus[endpoint] === true
        : !isOffDeviceEndpointName(endpoint);
    const restrict = <T extends Record<string, ToolRegistryEntry>>(
      registry: T,
    ): T =>
      Object.fromEntries(
        Object.entries(registry).map(([id, tool]) => [
          id,
          {
            ...tool,
            hiddenFromToolList:
              tool.hiddenFromToolList ||
              Boolean(tool.endpoints?.length && !tool.endpoints.some(usable)),
          },
        ]),
      ) as T;
    return {
      allTools: restrict(catalog.allTools),
      regularTools: restrict(catalog.regularTools),
      superTools: restrict(catalog.superTools),
      linkTools: catalog.linkTools,
    };
  }, [catalog, endpointStatus, localOnly, offlineLicensed]);
}
