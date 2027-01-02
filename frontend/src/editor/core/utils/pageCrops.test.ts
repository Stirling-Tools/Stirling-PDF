import { describe, expect, test } from "vitest";
import { viewRectToPdfBox, type PageGeometry } from "@editor/utils/pageCrops";

const letter = (
  rotate: number,
  view: PageGeometry["view"] = [0, 0, 612, 792],
): PageGeometry => ({
  view,
  rotate,
});

describe("view space and PDF space", () => {
  test("an unrotated page flips y about the page height", () => {
    const box = viewRectToPdfBox(
      { x: 50, y: 100, width: 200, height: 300 },
      letter(0),
    );
    expect(box).toEqual({ x: 50, y: 392, width: 200, height: 300 });
  });

  test("a view box offset from the origin shifts the result", () => {
    const box = viewRectToPdfBox(
      { x: 0, y: 0, width: 10, height: 10 },
      letter(0, [20, 30, 632, 822]),
    );
    expect(box).toEqual({ x: 20, y: 812, width: 10, height: 10 });
  });

  test("a page turned 90° maps the displayed top-left to the PDF's bottom-left", () => {
    const box = viewRectToPdfBox(
      { x: 0, y: 0, width: 100, height: 50 },
      letter(90),
    );
    expect(box).toEqual({ x: 0, y: 0, width: 50, height: 100 });
  });

  test("a page turned 270° maps the displayed top-left to the PDF's top-right", () => {
    const box = viewRectToPdfBox(
      { x: 0, y: 0, width: 100, height: 50 },
      letter(270),
    );
    expect(box).toEqual({ x: 562, y: 692, width: 50, height: 100 });
  });

  test.each([180, -180, 540])(
    "a half turn at %i° maps the displayed top-left to the PDF's top-right corner",
    (rotate) => {
      const box = viewRectToPdfBox(
        { x: 0, y: 0, width: 100, height: 50 },
        letter(rotate),
      );
      expect(box).toEqual({ x: 512, y: 0, width: 100, height: 50 });
    },
  );
});
