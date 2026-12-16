import { describe, expect, test } from "vitest";
import { unturnPagePoint } from "@editor/components/viewer/hooks/useLastPageClick";

describe("unturnPagePoint", () => {
  // The unrotated page's top-left corner, wherever each turn shows it.
  test.each([
    [0, 0, 0],
    [1, 1, 0],
    [2, 1, 1],
    [3, 0, 1],
  ])("at %i quarter turns the top-left shows at (%d, %d)", (turns, u, v) => {
    expect(unturnPagePoint(u, v, turns)).toEqual({ x: 0, y: 0 });
  });

  test("a full turn is no turn", () => {
    expect(unturnPagePoint(0.2, 0.7, 4)).toEqual({ x: 0.2, y: 0.7 });
  });
});
