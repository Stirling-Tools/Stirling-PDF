import { describe, expect, test } from "vitest";
import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import type {
  PageSnapshot,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import { detectLists } from "@editor/tools/pdfTextEditor/util/listDetection";

/** A line at `y` from `x`, 6pt a character wide. */
function run(id: string, y: number, text: string, x = 72): TextRunSnapshot {
  return {
    id,
    pageIndex: 0,
    text,
    bounds: { x, y, width: text.length * 6, height: 12 },
  } as TextRunSnapshot;
}

/** Each list found, as its items' ids and levels. */
function detect(runs: TextRunSnapshot[]): string[][] {
  return detectLists({
    pageIndex: 0,
    runs,
    display: DisplayTransform.identity(612, 792).toData(),
  } as PageSnapshot).map((items) =>
    items.map(({ run, level }) => `${run.id}:${level}`),
  );
}

describe("detectLists", () => {
  test("takes labelled lines read one after another, in reading order", () => {
    expect(
      detect([
        run("eggs", 680, "• Eggs"),
        run("title", 720, "Shopping"),
        run("milk", 700, "• Milk"),
        run("bread", 660, "• Bread"),
        run("body", 500, "That is all."),
      ]),
    ).toEqual([["milk:0", "eggs:0", "bread:0"]]);
  });

  test("nests the items indented under an item", () => {
    expect(
      detect([
        run("apples", 700, "1. Apples"),
        run("pears", 680, "2. Pears"),
        run("green", 660, "a. Green", 90),
        run("pale", 640, "• Pale", 108),
        run("red", 620, "b. Red", 90),
        run("plums", 600, "3. Plums"),
      ]),
    ).toEqual([
      ["apples:0", "pears:0", "green:1", "pale:2", "red:1", "plums:0"],
    ]);
  });

  test("ends a list at a line with no label", () => {
    expect(
      detect([
        run("a", 700, "• A"),
        run("b", 680, "• B"),
        run("note", 660, "Then some prose."),
        run("c", 640, "• C"),
        run("d", 620, "• D"),
      ]),
    ).toEqual([
      ["a:0", "b:0"],
      ["c:0", "d:0"],
    ]);
  });

  test("ends a list at a gap of several lines", () => {
    expect(
      detect([
        run("a", 700, "• A"),
        run("b", 680, "• B"),
        run("c", 600, "• C"),
        run("d", 580, "• D"),
      ]),
    ).toEqual([
      ["a:0", "b:0"],
      ["c:0", "d:0"],
    ]);
  });

  test("reads each column of lists down the page on its own", () => {
    expect(
      detect([
        run("l1", 700, "• Left one"),
        run("r1", 700, "• Right one", 320),
        run("l2", 680, "• Left two"),
        run("r2", 680, "• Right two", 320),
      ]),
    ).toEqual([
      ["l1:0", "l2:0"],
      ["r1:0", "r2:0"],
    ]);
  });

  test("splits bullets from numbers at the same indent", () => {
    expect(
      detect([
        run("a", 700, "• A"),
        run("b", 680, "• B"),
        run("one", 660, "1. One"),
        run("two", 640, "2. Two"),
      ]),
    ).toEqual([
      ["a:0", "b:0"],
      ["one:0", "two:0"],
    ]);
  });

  test("finds no list in one labelled line, nor in contents entries", () => {
    expect(
      detect([
        run("only", 700, "• Only"),
        run("intro", 600, "1. Introduction ........ 1"),
        run("methods", 580, "2. Methods ........ 4"),
      ]),
    ).toEqual([]);
  });
});
