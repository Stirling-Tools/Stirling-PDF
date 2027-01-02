import { describe, expect, test } from "vitest";
import {
  defaultParameters,
  validateRemovePagesParameters,
} from "@editor/hooks/tools/removePages/useRemovePagesParameters";

describe("validateRemovePagesParameters", () => {
  test("applies the shared n-function expression limit before submission", () => {
    expect(
      validateRemovePagesParameters({
        ...defaultParameters,
        pageNumbers: "n".repeat(8),
      }),
    ).toBe(true);
    expect(
      validateRemovePagesParameters({
        ...defaultParameters,
        pageNumbers: "n".repeat(9),
      }),
    ).toBe(false);
  });
});
