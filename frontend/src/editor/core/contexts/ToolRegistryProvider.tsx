import { useEffect, useMemo, useState } from "react";

import type { ToolId } from "@editor/types/toolId";
import type { ToolRegistry } from "@editor/data/toolsTaxonomy";
import ToolRegistryContext, {
  ToolRegistryCatalog,
} from "@editor/contexts/ToolRegistryContext";
import {
  useTranslatedToolCatalog,
  withToolOperationConfigs,
  type ToolOperationConfigMap,
} from "@editor/data/useTranslatedToolRegistry";

interface ToolRegistryProviderProps {
  children: React.ReactNode;
}

/** Operation configs are for execution and automation, not first paint. */
const OPERATION_CONFIG_IDLE_MS = 30_000;

export const ToolRegistryProvider: React.FC<ToolRegistryProviderProps> = ({
  children,
}) => {
  const baseCatalog = useTranslatedToolCatalog();
  const [operationConfigs, setOperationConfigs] =
    useState<ToolOperationConfigMap | null>(null);

  useEffect(() => {
    let active = true;
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", load);
      window.removeEventListener("keydown", load);
    };
    function load() {
      cleanup();
      void import("@editor/data/toolOperationConfigs").then(
        ({ TOOL_OPERATION_CONFIGS }) => {
          if (active) setOperationConfigs(TOOL_OPERATION_CONFIGS);
        },
      );
    }
    timer = window.setTimeout(load, OPERATION_CONFIG_IDLE_MS);
    window.addEventListener("pointerdown", load, { passive: true });
    window.addEventListener("keydown", load);
    let opensAutomation = false;
    try {
      const stored = JSON.parse(
        localStorage.getItem("stirlingpdf_preferences") ?? "{}",
      ) as { defaultStartupView?: string };
      opensAutomation = stored.defaultStartupView === "automate";
    } catch {
      // Storage unavailable: the route check below still covers direct links.
    }
    if (
      opensAutomation ||
      /(?:^|\/)(?:automate|pipeline)(?:\/|[?#]|$)/.test(
        window.location.pathname,
      ) ||
      new URLSearchParams(window.location.search).get("tool") === "automate"
    ) {
      load();
    }
    return () => {
      active = false;
      cleanup();
    };
  }, []);

  const catalog = useMemo(
    () =>
      operationConfigs
        ? withToolOperationConfigs(baseCatalog, operationConfigs)
        : baseCatalog,
    [baseCatalog, operationConfigs],
  );

  const contextValue = useMemo<ToolRegistryCatalog>(() => {
    const { regularTools, superTools, linkTools } = catalog;
    const allTools: ToolRegistry = {
      ...regularTools,
      ...superTools,
      ...linkTools,
    };

    const getToolById = (toolId: ToolId | null) => {
      if (!toolId) {
        return null;
      }
      return allTools[toolId] ?? null;
    };

    return {
      regularTools,
      superTools,
      linkTools,
      allTools,
      getToolById,
    };
  }, [catalog]);

  return (
    <ToolRegistryContext.Provider value={contextValue}>
      {children}
    </ToolRegistryContext.Provider>
  );
};
