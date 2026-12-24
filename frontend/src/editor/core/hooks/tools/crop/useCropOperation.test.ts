import { describe, expect, test } from "vitest";
import {
  cropFromApiParams,
  cropToApiParams,
} from "@editor/hooks/tools/crop/useCropOperation";
import {
  CropParameters,
  defaultParameters,
} from "@editor/hooks/tools/crop/useCropParameters";

describe("crop mappers", () => {
  // With autoCrop on the coordinates aren't sent, so they must not resurface on
  // the round trip; with autoCrop off the rectangle must survive intact.
  test.each<{ label: string; overrides: Partial<CropParameters> }>([
    { label: "autoCrop on", overrides: { autoCrop: true } },
    {
      label: "autoCrop off with a rectangle",
      overrides: {
        autoCrop: false,
        cropArea: { x: 10, y: 20, width: 300, height: 400 },
      },
    },
    {
      label: "single page selection",
      overrides: {
        applyToAll: false,
        pageNumbers: "3",
        cropArea: { x: 5, y: 5, width: 100, height: 200 },
      },
    },
    { label: "overwriting crops", overrides: { overwriteExistingCrops: true } },
  ])("round-trips backend params ($label)", ({ overrides }) => {
    const api = cropToApiParams({ ...defaultParameters, ...overrides });
    const roundTripped = cropToApiParams({
      ...defaultParameters,
      ...cropFromApiParams(api),
    });

    expect(roundTripped).toEqual(api);
  });

  test("applying to all sends every page and keeps cropped pages by default", () => {
    const api = cropToApiParams({ ...defaultParameters, pageNumbers: "2" });
    expect(api.pageNumbers).toBe("all");
    expect(api.overwriteExistingCrops).toBe(false);
  });

  test("a stored step without the overwrite field re-crops, as the server does", () => {
    expect(cropFromApiParams({ pageNumbers: "all" })).toMatchObject({
      applyToAll: true,
      overwriteExistingCrops: true,
    });
  });

  test("a stored page list opens on Apply to selected", () => {
    expect(cropFromApiParams({ pageNumbers: "1,3" })).toMatchObject({
      applyToAll: false,
      pageNumbers: "1,3",
    });
  });
});
