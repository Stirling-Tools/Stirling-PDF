import { describe, expect, test } from "vitest";
import { ocrToApiParams } from "@editor/hooks/tools/ocr/useOCROperation";
import { defaultParameters } from "@editor/hooks/tools/ocr/useOCRParameters";

describe("ocrToApiParams", () => {
  test.each([
    [[], { clean: false, cleanFinal: false }],
    [["clean"], { clean: true, cleanFinal: false }],
    [["cleanFinal"], { clean: true, cleanFinal: true }],
    [["clean", "cleanFinal"], { clean: true, cleanFinal: true }],
  ])("additionalOptions %j sends %j", (additionalOptions, expected) => {
    expect(
      ocrToApiParams({ ...defaultParameters, additionalOptions }),
    ).toMatchObject(expected);
  });
});
