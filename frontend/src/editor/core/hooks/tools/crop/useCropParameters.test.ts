import { describe, expect, test } from "vitest";
import {
  defaultParameters,
  validateCropParameters,
} from "@editor/hooks/tools/crop/useCropParameters";

describe("validateCropParameters", () => {
  test("applying to all ignores the page box", () => {
    expect(
      validateCropParameters({
        ...defaultParameters,
        applyToAll: true,
        pageNumbers: "",
      }),
    ).toBe(true);
  });

  test("accepts valid ranges when applying to selected pages", () => {
    expect(
      validateCropParameters({
        ...defaultParameters,
        applyToAll: false,
        pageNumbers: "1,3,5-8",
      }),
    ).toBe(true);
  });

  test("rejects invalid page syntax when applying to selected pages", () => {
    expect(
      validateCropParameters({
        ...defaultParameters,
        applyToAll: false,
        pageNumbers: "abc",
      }),
    ).toBe(false);
    expect(
      validateCropParameters({
        ...defaultParameters,
        applyToAll: false,
        pageNumbers: "2--3",
      }),
    ).toBe(false);
    expect(
      validateCropParameters({
        ...defaultParameters,
        applyToAll: false,
        pageNumbers: "",
      }),
    ).toBe(false);
  });

  test("accepts open-range syntax", () => {
    expect(
      validateCropParameters({
        ...defaultParameters,
        applyToAll: false,
        pageNumbers: "2-",
      }),
    ).toBe(true);
  });

  test("still validates the crop area independently of pages", () => {
    expect(
      validateCropParameters({
        ...defaultParameters,
        cropArea: { x: 0, y: 0, width: 0, height: 100 },
      }),
    ).toBe(false);
  });
});
