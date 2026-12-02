import { describe, expect, test } from "vitest";
import { toolSettingsFromApi } from "@editor/components/chat/uiActions/toolSettingsFromApi";

describe("toolSettingsFromApi", () => {
  test("a target size becomes Compress's file-size mode", () => {
    expect(
      toolSettingsFromApi("compress", { expectedOutputSize: "10MB" }),
    ).toEqual({
      compressionMethod: "filesize",
      fileSizeValue: "10",
      fileSizeUnit: "MB",
    });
  });

  test("a level without a size becomes Compress's quality mode", () => {
    expect(toolSettingsFromApi("compress", { optimizeLevel: 7 })).toEqual({
      compressionMethod: "quality",
      compressionLevel: 7,
    });
  });

  test("a tool whose settings share the API's names needs no translation", () => {
    expect(toolSettingsFromApi("rotate", { angle: 90 })).toEqual({});
  });
});
