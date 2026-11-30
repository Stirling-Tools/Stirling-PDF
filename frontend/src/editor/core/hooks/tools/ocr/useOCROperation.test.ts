import { describe, expect, test } from "vitest";
import {
  ocrFromApiParams,
  ocrToApiParams,
} from "@editor/hooks/tools/ocr/useOCROperation";
import { defaultParameters } from "@editor/hooks/tools/ocr/useOCRParameters";

describe("ocrToApiParams", () => {
  test("sends rotatePages when chosen", () => {
    expect(
      ocrToApiParams({ ...defaultParameters, additionalOptions: [] }),
    ).toMatchObject({ rotatePages: false });
    expect(
      ocrToApiParams({
        ...defaultParameters,
        additionalOptions: ["rotatePages"],
      }),
    ).toMatchObject({ rotatePages: true });
  });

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

describe("ocrFromApiParams", () => {
  test("restores rotatePages", () => {
    expect(ocrFromApiParams({ rotatePages: true }).additionalOptions).toEqual([
      "rotatePages",
    ]);
  });
});
