import type { ToolId } from "@editor/types/toolId";

type ApiParameters = Record<string, unknown>;
type ToolSettings = Record<string, unknown>;

const FILE_SIZE = /^(\d+(?:\.\d+)?)\s*(KB|MB)$/i;

function compressSettings(api: ApiParameters): ToolSettings {
  const settings: ToolSettings = {};
  const size =
    typeof api.expectedOutputSize === "string"
      ? FILE_SIZE.exec(api.expectedOutputSize.trim())
      : null;
  if (size) {
    settings.compressionMethod = "filesize";
    settings.fileSizeValue = size[1];
    settings.fileSizeUnit = size[2].toUpperCase();
  } else if (typeof api.optimizeLevel === "number") {
    settings.compressionMethod = "quality";
    settings.compressionLevel = api.optimizeLevel;
  }
  for (const flag of ["grayscale", "lineArt", "linearize"] as const) {
    if (typeof api[flag] === "boolean") settings[flag] = api[flag];
  }
  return settings;
}

function rotateSettings(api: ApiParameters): ToolSettings {
  return typeof api.angle === "number" ? { angle: api.angle } : {};
}

function removePagesSettings(api: ApiParameters): ToolSettings {
  return typeof api.pageNumbers === "string"
    ? { pageNumbers: api.pageNumbers }
    : {};
}

function ocrSettings(api: ApiParameters): ToolSettings {
  const settings: ToolSettings = {};
  if (Array.isArray(api.languages)) settings.languages = api.languages;
  if (typeof api.ocrType === "string") settings.ocrType = api.ocrType;
  if (typeof api.ocrRenderType === "string")
    settings.ocrRenderType = api.ocrRenderType;
  return settings;
}

/**
 * The reverse of each tool's `operationConfig`: turns the API parameters the AI chose into the
 * tool's own settings. A tool missing here still opens on the right file, with its defaults.
 */
const MAPPERS: Partial<Record<ToolId, (api: ApiParameters) => ToolSettings>> = {
  compress: compressSettings,
  rotate: rotateSettings,
  removePages: removePagesSettings,
  ocr: ocrSettings,
};

export function toolSettingsFromApi(
  toolId: ToolId,
  api: ApiParameters | undefined,
): ToolSettings {
  const mapper = MAPPERS[toolId];
  return mapper && api ? mapper(api) : {};
}
