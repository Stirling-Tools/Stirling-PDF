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
    expect(
      toolSettingsFromApi("compress", { optimizeLevel: 7, grayscale: true }),
    ).toEqual({
      compressionMethod: "quality",
      compressionLevel: 7,
      grayscale: true,
    });
  });

  test("settings of the wrong type are dropped rather than passed through", () => {
    expect(toolSettingsFromApi("rotate", { angle: "90" })).toEqual({});
    expect(
      toolSettingsFromApi("removePages", { pageNumbers: "2,4-6" }),
    ).toEqual({ pageNumbers: "2,4-6" });
  });

  test("a tool with no mapping opens with its defaults", () => {
    expect(toolSettingsFromApi("merge", { sortType: "name" })).toEqual({});
  });
});
