// @vitest-environment node
import { describe, it, expect } from "vitest";
import { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import { LineGrouper } from "@editor/tools/pdfTextEditor/pdfium/LineGrouper";
import { ParagraphGrouper } from "@editor/tools/pdfTextEditor/pdfium/ParagraphGrouper";

// Reproduces the "Plus Many More" two-column bulleted-list geometry from
// public/samples/Sample.pdf page 3: bullets are separate text objects.

let ptr = 1000;
function mkRun(opts: {
  x: number;
  width: number;
  f: number;
  fs: number;
  text: string;
}): TextRun {
  return new TextRun({
    id: `r${ptr}`,
    pageIndex: 0,
    bounds: { x: opts.x, y: opts.f, width: opts.width, height: opts.fs },
    matrix: { a: opts.fs, b: 0, c: 0, d: opts.fs, e: opts.x, f: opts.f },
    text: opts.text,
    fontId: "pdf:1:Test",
    fontSize: opts.fs,
    fill: { r: 0, g: 0, b: 0, a: 255 },
    fontSubset: false,
    pdfiumObjPtr: ptr++,
    containerPtr: 0,
  });
}

function group(runs: TextRun[]): TextRun[] {
  const page = new Page({ index: 0, pagePtr: 1, width: 600, height: 800 });
  page.setRuns(runs);
  page.loaded = true;
  LineGrouper.apply(page);
  ParagraphGrouper.apply(page);
  return page.runs;
}

describe("bullet-to-item grouping (Plus Many More)", () => {
  it("pairs each bullet with its own item and keeps columns separate", () => {
    const runs: TextRun[] = [
      // Bottom "Plus Many More" section: bullet fs13.5, item fs11.3, bullet
      // baseline ~2.3pt above the item, ~14-17pt indent.
      mkRun({ x: 66, width: 3, f: 178.9, fs: 13.5, text: "• " }),
      mkRun({
        x: 83,
        width: 111,
        f: 176.6,
        fs: 11.3,
        text: "OCR  text  recognition",
      }),
      mkRun({ x: 66, width: 3, f: 153.4, fs: 13.5, text: "• " }),
      mkRun({ x: 83, width: 80, f: 151.1, fs: 11.3, text: "Compress  PDFs" }),
      // RIGHT column (gutter ~245pt to the right)
      mkRun({ x: 311, width: 3, f: 178.9, fs: 13.5, text: "• " }),
      mkRun({ x: 328, width: 101, f: 176.6, fs: 11.3, text: "Flatten  forms" }),
      mkRun({ x: 311, width: 3, f: 153.4, fs: 13.5, text: "• " }),
      mkRun({
        x: 328,
        width: 95,
        f: 151.1,
        fs: 11.3,
        text: "PDF/A  conversion",
      }),
    ];
    const out = group(runs);

    // No orphan bullet-only run (the reported bug = a stacked bullet column).
    const orphan = out.find(
      (r) => /^[\s•]+$/.test(r.text) && (r.text.match(/•/g) ?? []).length >= 2,
    );
    expect(orphan, `orphan bullet run: ${orphan?.text}`).toBeUndefined();

    // Each item's run starts with the bullet and does not swallow a foreign item.
    const ocr = out.find((r) => /OCR\s+text/.test(r.text));
    expect(ocr, "OCR run exists").toBeTruthy();
    expect(ocr!.text.trimStart().startsWith("•")).toBe(true);
    expect(ocr!.text).not.toMatch(/Flatten/); // not merged across the gutter

    const flatten = out.find((r) => /Flatten\s+forms/.test(r.text));
    expect(flatten, "Flatten run exists").toBeTruthy();
    expect(flatten!.text.trimStart().startsWith("•")).toBe(true);
    expect(flatten!.text).not.toMatch(/OCR/);
  });

  it("pairs same-baseline bullets (upper lists) with their item", () => {
    const runs: TextRun[] = [
      mkRun({ x: 66, width: 3, f: 642.4, fs: 10.5, text: "• " }),
      mkRun({
        x: 80,
        width: 91,
        f: 642.4,
        fs: 10.5,
        text: "Merge  &  split  PDFs",
      }),
    ];
    const out = group(runs);
    const merge = out.find((r) => /Merge/.test(r.text));
    expect(merge!.text.trimStart().startsWith("•")).toBe(true);
  });
});

describe("list items as paragraphs", () => {
  const line = (x: number, f: number, text: string) =>
    mkRun({ x, width: text.length * 6, f, fs: 12, text });
  const texts = (runs: TextRun[]) =>
    group(runs).map((run) => run.text.replace(/ +/g, " "));

  it("starts a paragraph at each bullet, and at the first after a lead-in", () => {
    expect(
      texts([
        line(72, 700, "Shopping list for the week ahead of us all"),
        line(72, 686, "• Milk"),
        line(72, 672, "• Eggs"),
      ]),
    ).toEqual([
      "Shopping list for the week ahead of us all",
      "• Milk",
      "• Eggs",
    ]);
  });

  it("starts a paragraph at a number after a line the author ended", () => {
    expect(
      texts([
        line(72, 700, "Do these:"),
        line(72, 686, "1. Apples"),
        line(72, 672, "2. Pears"),
      ]),
    ).toEqual(["Do these:", "1. Apples", "2. Pears"]);
  });

  it("keeps a number a wrapped sentence starts its line with", () => {
    const wide = "The results are listed in the table that follows section";
    expect(
      texts([
        line(72, 700, wide),
        line(72, 686, "2. The rest are below it."),
        line(72, 672, wide),
      ]),
    ).toEqual([`${wide}\n2. The rest are below it.\n${wide}`]);
  });

  it("keeps an item's wrapped lines, lined up after its label, in its paragraph", () => {
    expect(
      texts([
        mkRun({ x: 72, width: 6, f: 700, fs: 12, text: "•" }),
        mkRun({ x: 90, width: 300, f: 700, fs: 12, text: "A long item that" }),
        line(90, 686, "wraps onto a second line"),
        mkRun({ x: 72, width: 6, f: 672, fs: 12, text: "•" }),
        mkRun({ x: 90, width: 30, f: 672, fs: 12, text: "Next" }),
      ]),
    ).toEqual(["• A long item that\nwraps onto a second line", "• Next"]);
  });
});
