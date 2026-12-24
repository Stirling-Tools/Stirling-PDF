import { useMemo } from "react";
import { ToolId } from "@editor/types/toolId";
import { ToolRegistryEntry } from "@editor/data/toolsTaxonomy";

export function useFavoriteToolItems(
  favoriteTools: ToolId[],
  toolRegistry: Partial<Record<ToolId, ToolRegistryEntry>>,
): Array<{ id: ToolId; tool: ToolRegistryEntry }> {
  return useMemo(() => {
    return favoriteTools
      .map((toolId) => {
        const tool = toolRegistry[toolId];
        return tool && !tool.hiddenFromToolList ? { id: toolId, tool } : null;
      })
      .filter((x): x is { id: ToolId; tool: ToolRegistryEntry } => x !== null)
      .filter(
        ({ id, tool }) =>
          Boolean(tool.component) ||
          Boolean(tool.link) ||
          id === "read" ||
          id === "multiTool",
      );
  }, [favoriteTools, toolRegistry]);
}
