import { describe, expect, test } from "vitest";
import type { DisplayBox } from "@editor/tools/pdfTextEditor/util/elementPlacement";
import {
  layoutOrder,
  textDirection,
  type LayoutItem,
} from "@editor/tools/pdfTextEditor/util/layoutOrder";

/** A box `width` wide and 10 high with its top-left corner at (left, top), y-up. */
function box(left: number, top: number, width = 200, height = 10): DisplayBox {
  return { left, right: left + width, top, bottom: top - height };
}

function items(boxes: Record<string, DisplayBox[]>): LayoutItem<string>[] {
  return Object.entries(boxes).map(([key, b]) => ({ key, boxes: b }));
}

// Lines of a two-column page, baselines level across the gutter, as most are.
const COLUMNS = {
  left1: [box(72, 700)],
  left2: [box(72, 686)],
  right1: [box(320, 700)],
  right2: [box(320, 686)],
};

describe("layoutOrder", () => {
  test("reads a column to its foot before the next, left to right", () => {
    expect(layoutOrder(items(COLUMNS), "ltr")).toEqual([
      "left1",
      "left2",
      "right1",
      "right2",
    ]);
  });

  test("reads the right column first in a right-to-left script", () => {
    expect(layoutOrder(items(COLUMNS), "rtl")).toEqual([
      "right1",
      "right2",
      "left1",
      "left2",
    ]);
  });

  test("reads a title across the columns first, and a figure across them between their halves", () => {
    const page = items({
      title: [box(72, 740, 448)],
      ...COLUMNS,
      figure: [box(72, 650, 448, 100)],
      after1: [box(72, 520)],
      after2: [box(320, 520)],
    });
    expect(layoutOrder(page, "ltr")).toEqual([
      "title",
      "left1",
      "left2",
      "right1",
      "right2",
      "figure",
      "after1",
      "after2",
    ]);
  });

  test("keeps a column whose first line starts lower than its neighbour's", () => {
    const page = items({
      left1: [box(72, 700)],
      left2: [box(72, 686)],
      right1: [box(320, 686)],
      right2: [box(320, 672)],
    });
    expect(layoutOrder(page, "ltr")).toEqual([
      "left1",
      "left2",
      "right1",
      "right2",
    ]);
  });

  test("reads content on either side of the page, but not side by side, top to bottom", () => {
    const page = items({
      date: [box(400, 700, 100)],
      greeting: [box(72, 680, 100)],
    });
    expect(layoutOrder(page, "ltr")).toEqual(["date", "greeting"]);
    expect(layoutOrder(page, "rtl")).toEqual(["date", "greeting"]);
  });

  test("reads what a rule divides as bands, the rule itself not at all", () => {
    const page = items({
      ...COLUMNS,
      figure: [box(72, 610, 50, 50)],
    });
    expect(layoutOrder(page, "ltr")[2]).toBe("figure");
    expect(layoutOrder(page, "ltr", [box(72, 640, 468, 1)])).toEqual([
      "left1",
      "left2",
      "right1",
      "right2",
      "figure",
    ]);
  });

  test("places content drawn in several places where its first part reads", () => {
    const page = items({
      flowing: [box(72, 686), box(320, 700)],
      heading: [box(72, 700)],
      after: [box(320, 686)],
    });
    expect(layoutOrder(page, "ltr")).toEqual(["heading", "flowing", "after"]);
  });

  test("reads a table row by row, its cells in the script's direction", () => {
    const table = items({
      item: [box(72, 700, 30)],
      qty: [box(300, 700, 20)],
      widget: [box(72, 670, 40)],
      five: [box(300, 670, 8)],
      gadget: [box(72, 640, 40)],
      three: [box(300, 640, 8)],
    });
    expect(layoutOrder(table, "ltr")).toEqual([
      "item",
      "qty",
      "widget",
      "five",
      "gadget",
      "three",
    ]);
    expect(layoutOrder(table, "rtl")).toEqual([
      "qty",
      "item",
      "five",
      "widget",
      "three",
      "gadget",
    ]);
  });

  test("reads a table row by row with a cell that wraps, one left empty and one set larger", () => {
    const table = items({
      item: [box(72, 700, 30)],
      qty: [box(300, 701, 20, 12)],
      widget: [box(72, 670, 150), box(72, 656, 120)],
      five: [box(300, 670, 8)],
      gadget: [box(72, 630, 40)],
      total: [box(72, 600, 40)],
      eight: [box(300, 600, 8)],
    });
    expect(layoutOrder(table, "ltr")).toEqual([
      "item",
      "qty",
      "widget",
      "five",
      "gadget",
      "total",
      "eight",
    ]);
  });

  test("reads short columns that line up only once by column", () => {
    const page = items({
      left1: [box(72, 700, 40)],
      left2: [box(72, 680, 40)],
      right1: [box(300, 700, 40)],
      right2: [box(300, 670, 40)],
    });
    expect(layoutOrder(page, "ltr")).toEqual([
      "left1",
      "left2",
      "right1",
      "right2",
    ]);
  });

  test("reads words on one line in the script's direction", () => {
    const page = items({
      first: [box(72, 700, 40)],
      second: [box(115, 701, 40)],
    });
    expect(layoutOrder(page, "ltr")).toEqual(["first", "second"]);
    expect(layoutOrder(page, "rtl")).toEqual(["second", "first"]);
  });
});

describe("textDirection", () => {
  test("follows most of the letters, whatever the numbers and punctuation", () => {
    expect(
      textDirection([
        "\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd",
        "2026.",
        "PDF",
      ]),
    ).toBe("rtl");
    expect(
      textDirection(["\u0645\u0631\u062d\u0628\u0627", "Hello world"]),
    ).toBe("ltr");
    expect(textDirection([])).toBe("ltr");
  });
});
