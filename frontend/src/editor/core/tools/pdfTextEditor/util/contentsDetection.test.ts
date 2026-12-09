import { describe, expect, test } from "vitest";
import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import type {
  PageSnapshot,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import { detectContents } from "@editor/tools/pdfTextEditor/util/contentsDetection";

/** A line at `y` from `x`, 6pt a character wide. */
function run(
  id: string,
  y: number,
  text: string,
  extra: Partial<TextRunSnapshot> & { x?: number; width?: number } = {},
): TextRunSnapshot {
  const { x = 72, width = text.length * 6, ...rest } = extra;
  return {
    id,
    pageIndex: 0,
    text,
    bounds: { x, y, width, height: 12 },
    ...rest,
  } as TextRunSnapshot;
}

function detect(runs: TextRunSnapshot[], rotated = false): string[][] {
  const display = rotated
    ? DisplayTransform.fromCropAndRotate(0, 0, 612, 792, 1, 792, 612)
    : DisplayTransform.identity(612, 792);
  return detectContents({
    pageIndex: 0,
    runs,
    display: display.toData(),
  } as PageSnapshot).map((group) => group.map((r) => r.id));
}

describe("detectContents", () => {
  test("groups consecutive lines ending in page numbers after leader dots, in reading order", () => {
    expect(
      detect([
        run("methods", 670, "Methods ........ 4"),
        run("title", 720, "Contents"),
        run("intro", 690, "Introduction ........ 1"),
        run("results", 650, "Results ........ 9"),
        run("body", 500, "This report covers the year."),
      ]),
    ).toEqual([["intro", "methods", "results"]]);
  });

  test("takes leader dots run straight into the page number", () => {
    expect(
      detect([
        run("a", 700, "Introduction....1"),
        run("b", 680, "Methods....4"),
      ]),
    ).toEqual([["a", "b"]]);
  });

  test("takes lines without leaders when their numbers line up on the right", () => {
    expect(
      detect([
        run("a", 700, "Introduction 1", { width: 300 }),
        run("b", 680, "Methods 4", { x: 90, width: 282 }),
        run("c", 660, "Results 12", { width: 300 }),
      ]),
    ).toEqual([["a", "b", "c"]]);
  });

  test("ignores ordinary lines that happen to end in a number", () => {
    expect(
      detect([
        run("a", 700, "Founded in 1998"),
        run("b", 680, "Expanded in 2004 and 2005"),
        run("c", 640, "Chapter 1"),
        run("d", 620, "Chapter 2"),
      ]),
    ).toEqual([]);
  });

  test("ends a group at other text, and needs two entries", () => {
    expect(
      detect([
        run("a", 700, "Overview ... 1"),
        run("b", 680, "Summary ... 2"),
        run("gap", 660, "Figures"),
        run("c", 640, "Figure 1 ... 3"),
      ]),
    ).toEqual([["a", "b"]]);
  });

  test("reads a quarter-turned page as it is shown", () => {
    // Turned a quarter, a line runs up the raw page: its raw x is how far
    // down the shown page it sits, and its raw height is its length.
    const turned = (id: string, x: number, text: string) => ({
      ...run(id, 0, text),
      bounds: { x, y: 72, width: 12, height: text.length * 6 },
    });
    expect(
      detect(
        [
          turned("c", 140, "Results ........ 9"),
          turned("title", 80, "Contents"),
          turned("a", 100, "Introduction and scope ........ 1"),
          turned("body", 200, "This report covers the year."),
          turned("b", 120, "Methods ........ 4"),
        ],
        true,
      ),
    ).toEqual([["a", "b", "c"]]);
  });

  test("skips artifacts, footers, and lines in several-line runs", () => {
    expect(
      detect([
        run("a", 700, "Overview ... 1"),
        run("b", 680, "Summary ... 2"),
        run("footer", 30, "Annual report .... 3"),
        run("artifact", 660, "Page ... 5", { artifact: true }),
        run("two", 600, "Alpha ... 3\nBeta ... 4"),
      ]),
    ).toEqual([["a", "b"]]);
  });
});
