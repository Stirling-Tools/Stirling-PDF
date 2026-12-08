import { describe, expect, test } from "vitest";
import type { TextRunSnapshot } from "@editor/tools/pdfTextEditor/types";
import { detectContents } from "@editor/tools/pdfTextEditor/util/contentsDetection";

function run(
  id: string,
  y: number,
  text: string,
  extra: Partial<TextRunSnapshot> = {},
): TextRunSnapshot {
  return {
    id,
    pageIndex: 0,
    text,
    bounds: { x: 72, y, width: 200, height: 12 },
    ...extra,
  } as TextRunSnapshot;
}

const ids = (groups: TextRunSnapshot[][]) =>
  groups.map((group) => group.map((r) => r.id));

describe("detectContents", () => {
  test("groups consecutive lines ending in page numbers, in reading order", () => {
    const runs = [
      run("methods", 670, "Methods ........ 4"),
      run("title", 720, "Contents"),
      run("intro", 690, "Introduction ........ 1"),
      run("results", 650, "Results 9"),
      run("body", 500, "This report covers the year."),
    ];
    expect(ids(detectContents(runs))).toEqual([
      ["intro", "methods", "results"],
    ]);
  });

  test("ends a group at other text, and needs two entries", () => {
    const runs = [
      run("a", 700, "Overview ... 1"),
      run("b", 680, "Summary ... 2"),
      run("gap", 660, "Figures"),
      run("c", 640, "Figure 1 ... 3"),
    ];
    expect(ids(detectContents(runs))).toEqual([["a", "b"]]);
  });

  test("skips artifacts such as a page number, and lines in several-line runs", () => {
    const runs = [
      run("a", 700, "Overview ... 1"),
      run("b", 680, "Summary ... 2"),
      run("footer", 40, "Page 5", { artifact: true }),
      run("two", 600, "Alpha ... 3\nBeta ... 4"),
    ];
    expect(ids(detectContents(runs))).toEqual([["a", "b"]]);
  });
});
