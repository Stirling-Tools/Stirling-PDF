import type { ToolId } from "@editor/types/toolId";

type ApiParameters = Record<string, unknown>;
type ToolSettings = Record<string, unknown>;

const FILE_SIZE = /^(\d+(?:\.\d+)?)\s*(KB|MB)$/i;

function compressSettings(api: ApiParameters): ToolSettings {
  const size =
    typeof api.expectedOutputSize === "string"
      ? FILE_SIZE.exec(api.expectedOutputSize.trim())
      : null;
  if (size) {
    return {
      compressionMethod: "filesize",
      fileSizeValue: size[1],
      fileSizeUnit: size[2].toUpperCase(),
    };
  }
  if (typeof api.optimizeLevel === "number") {
    return {
      compressionMethod: "quality",
      compressionLevel: api.optimizeLevel,
    };
  }
  return {};
}

/**
 * Settings a tool names differently from its API parameters, translated from what the AI chose.
 * Settings with the same name and type need no entry: tools take those as they are.
 */
const MAPPERS: Partial<Record<ToolId, (api: ApiParameters) => ToolSettings>> = {
  compress: compressSettings,
};

export function toolSettingsFromApi(
  toolId: ToolId,
  api: ApiParameters | undefined,
): ToolSettings {
  const mapper = MAPPERS[toolId];
  return mapper && api ? mapper(api) : {};
}
