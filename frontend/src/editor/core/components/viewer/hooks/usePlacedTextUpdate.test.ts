import { describe, expect, test } from "vitest";
import { resizeFromTextStart } from "@editor/components/viewer/hooks/usePlacedTextUpdate";

const PAGE = { width: 600, height: 800 };
const RECT = { origin: { x: 100, y: 200 }, size: { width: 50, height: 20 } };

describe("resizeFromTextStart", () => {
  test.each([
    [0, { x: 100, y: 200 }],
    [1, { x: 70, y: 200 }],
    [2, { x: 70, y: 180 }],
    [3, { x: 100, y: 180 }],
  ])("keeps the text's first corner at %i quarter turns", (turns, origin) => {
    const size = { width: 80, height: 40 };
    expect(resizeFromTextStart(RECT, size, turns, PAGE)).toEqual({
      origin,
      size,
    });
  });

  test("moves text back onto the page when it would run off the edge", () => {
    const size = { width: 550, height: 20 };
    expect(resizeFromTextStart(RECT, size, 0, PAGE).origin).toEqual({
      x: 50,
      y: 200,
    });
  });
});
