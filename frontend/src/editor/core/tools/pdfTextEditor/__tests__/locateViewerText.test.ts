import { describe, it, expect } from "vitest";
import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import { locateViewerText } from "@editor/tools/pdfTextEditor/util/locateViewerText";
import type {
  PageSnapshot,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";

const HEIGHT = 800;

/** A run of `text` whose bottom-left corner sits at (x, y) in PDF space. */
function run(id: string, text: string, x = 0, y = 0): TextRunSnapshot {
  return {
    id,
    text,
    bounds: { x, y, width: 100, height: 10 },
  } as TextRunSnapshot;
}

function page(runs: TextRunSnapshot[], rotate = 0): PageSnapshot {
  const display = { ...DisplayTransform.identity(600, HEIGHT), rotate };
  return { pageIndex: 0, runs, display } as unknown as PageSnapshot;
}

describe("locateViewerText", () => {
  it("selects the span of a run that holds the whole selection", () => {
    const found = locateViewerText(
      page([run("a", "Intro"), run("b", "Hello brave world")]),
      "brave",
    );
    expect(found).toEqual({ runId: "b", range: { start: 6, end: 11 } });
  });

  it("takes the part of a selection one run holds, trimmed", () => {
    const found = locateViewerText(
      page([run("a", "First line"), run("b", "Second line")]),
      "  First line \nSecond line",
    );
    expect(found).toEqual({ runId: "a", range: { start: 0, end: 10 } });
  });

  it("selects across the lines of a paragraph run", () => {
    const found = locateViewerText(
      page([run("a", "Intro"), run("b", "One two\nthree  four\nfive")]),
      "two\r\nthree four\r\nfi",
    );
    expect(found).toEqual({ runId: "b", range: { start: 4, end: 22 } });
  });

  it("falls back to the run holding the most of a line split across runs", () => {
    const found = locateViewerText(
      page([run("a", "Hello world"), run("b", "and more")]),
      "world and more",
    );
    expect(found).toEqual({ runId: "a", range: { start: 6, end: 11 } });
  });

  it("picks the repeat nearest the viewer's selection", () => {
    const p = page([run("top", "the", 0, 700), run("bottom", "the", 0, 100)]);
    // 690px from the top is near the bottom run (y 100..110 from the bottom).
    const found = locateViewerText(p, "the", {
      x: 0,
      y: HEIGHT - 110,
      width: 100,
      height: 10,
    });
    expect(found?.runId).toBe("bottom");
  });

  it("picks the copy within a run nearest the viewer's selection", () => {
    // One line, x 0..100: the second "2023" sits at the far right.
    const p = page([run("a", "2023 then more words and 2023", 0, 700)]);
    const found = locateViewerText(p, "2023", {
      x: 85,
      y: HEIGHT - 710,
      width: 15,
      height: 10,
    });
    expect(found).toEqual({ runId: "a", range: { start: 25, end: 29 } });
  });

  it("picks the copy on the paragraph line the selection is on", () => {
    const para = {
      ...run("a", "2023 opens it and later 2023 closes", 0, 680),
      bounds: { x: 0, y: 680, width: 100, height: 30 },
      paragraphLineCount: 2,
    } as TextRunSnapshot;
    // Left end of the second line, the lower half of the box.
    const found = locateViewerText(page([para]), "2023", {
      x: 0,
      y: HEIGHT - 690,
      width: 15,
      height: 10,
    });
    expect(found?.range).toEqual({ start: 24, end: 28 });
  });

  it("picks the copy nearest the selection over the run whose centre is nearest", () => {
    // 10pt characters: the short run's centre is nearer the selection than the long run's.
    const long = {
      ...run("long", "and the rest of a long line of text", 0, 700),
      bounds: { x: 0, y: 700, width: 350, height: 10 },
    };
    const found = locateViewerText(
      page([long, run("short", "the end", 0, 688)]),
      "the",
      {
        x: 40,
        y: HEIGHT - 710,
        width: 30,
        height: 10,
      },
    );
    expect(found).toEqual({ runId: "long", range: { start: 4, end: 7 } });
  });

  it("keeps the first repeat on a rotated page", () => {
    const p = page(
      [run("top", "the", 0, 700), run("bottom", "the", 0, 100)],
      1,
    );
    const found = locateViewerText(p, "the", {
      x: 0,
      y: HEIGHT - 110,
      width: 100,
      height: 10,
    });
    expect(found?.runId).toBe("top");
  });

  it("finds nothing for blank or absent text", () => {
    const p = page([run("a", "Hello")]);
    expect(locateViewerText(p, "  \n ")).toBeNull();
    expect(locateViewerText(p, "zzz")).toBeNull();
  });
});
