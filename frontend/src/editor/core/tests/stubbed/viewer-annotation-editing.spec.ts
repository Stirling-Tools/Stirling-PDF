import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  FIXTURES,
  averageColour,
  downloadViewerPdf,
  openInViewer,
  savedAnnotations,
  viewerPage,
  type Fraction,
} from "@editor/tests/helpers/viewer";
import {
  A4,
  chooseAnnotationTool,
  clickOnPage,
  dragOnPage,
  expectRectAround,
  openForAnnotating,
  saveAndDownload,
} from "@editor/tests/helpers/viewer-annotations";

/**
 * What happens to annotations after they are drawn: undo and redo, moving,
 * saving beside the ones a file already has, and opening a saved file again.
 */

const CANVAS_PDF = path.join(FIXTURES, "annotation-canvas-sample.pdf");
const COMMENTED_PDF = path.join(FIXTURES, "annotations_out_of_order.pdf");

// The first text line of annotation-canvas-sample.pdf, as a part of the page.
const FIRST_LINE: Fraction = {
  x: 60 / 595,
  y: (842 - 802) / 842,
  width: 240 / 595,
  height: 20 / 842,
};
const FIRST_LINE_Y = 780 + 24 * 0.35;

async function highlightFirstLine(page: Page): Promise<void> {
  await chooseAnnotationTool(page, "Highlight");
  await dragOnPage(
    page,
    { x: 62, y: FIRST_LINE_Y },
    { x: 300, y: FIRST_LINE_Y },
  );
}

/** How yellow the first line looks: red minus blue, near 0 for black on white. */
async function firstLineYellowness(page: Page): Promise<number> {
  const [red, , blue] = await averageColour(
    page,
    viewerPage(page, 0),
    FIRST_LINE,
  );
  return red - blue;
}

const HIGHLIGHTED = 60;
const PLAIN = 15;

test.describe("Annotations after drawing", () => {
  test.describe.configure({ timeout: 120_000 });

  test("Undo takes a highlight away and redo brings it back", async ({
    page,
  }, testInfo) => {
    await openForAnnotating(page, CANVAS_PDF);
    await expect.poll(() => firstLineYellowness(page)).toBeLessThan(PLAIN);
    await highlightFirstLine(page);
    await expect
      .poll(() => firstLineYellowness(page))
      .toBeGreaterThan(HIGHLIGHTED);

    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => firstLineYellowness(page)).toBeLessThan(PLAIN);

    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect
      .poll(() => firstLineYellowness(page))
      .toBeGreaterThan(HIGHLIGHTED);

    const saved = savedAnnotations(await saveAndDownload(page, testInfo));
    expect(saved.map((a) => a.subtype)).toEqual(["Highlight"]);
  });

  test("A shape moved with Select and Edit is saved where it was dropped", async ({
    page,
  }, testInfo) => {
    await openForAnnotating(page, CANVAS_PDF);
    await chooseAnnotationTool(page, "Square");
    await dragOnPage(page, { x: 100, y: 400 }, { x: 300, y: 250 });

    // A hollow square is selected by its edge; once selected, its middle drags it.
    await chooseAnnotationTool(page, "Select and Edit");
    await clickOnPage(page, { x: 100, y: 325 });
    await expect(
      page.locator("[data-annotation-selection-menu]").first(),
    ).toBeVisible();
    await dragOnPage(page, { x: 200, y: 325 }, { x: 300, y: 225 });

    const saved = savedAnnotations(await saveAndDownload(page, testInfo));
    expect(saved.map((a) => a.subtype)).toEqual(["Square"]);
    expectRectAround(saved[0].rect, { x: 200, y: 300 }, { x: 400, y: 150 });
  });

  test("Comments already in the file are kept beside a new annotation", async ({
    page,
  }, testInfo) => {
    const original = await PDFDocument.load(fs.readFileSync(COMMENTED_PDF));
    const before = original
      .getPages()
      .map((_, index) => savedAnnotations(original, index));
    const { width, height } = original.getPage(0).getSize();

    await openForAnnotating(page, COMMENTED_PDF);
    await chooseAnnotationTool(page, "Square");
    await dragOnPage(
      page,
      { x: width * 0.3, y: height * 0.3 },
      { x: width * 0.5, y: height * 0.2 },
      0,
      {
        width,
        height,
      },
    );

    const saved = await saveAndDownload(page, testInfo);
    expect(saved.getPageCount()).toBe(original.getPageCount());
    const after = saved
      .getPages()
      .map((_, index) => savedAnnotations(saved, index));
    const comments = (annotations: (typeof before)[number]) =>
      annotations
        .filter((a) => a.subtype === "Text")
        .map((a) => a.contents)
        .sort();
    after.forEach((annotations, index) =>
      expect(comments(annotations)).toEqual(comments(before[index])),
    );
    expect(after[0].filter((a) => a.subtype === "Square")).toHaveLength(1);
    expect(
      after
        .slice(1)
        .flat()
        .filter((a) => a.subtype === "Square"),
    ).toHaveLength(0);
  });
});

// Two tests so the file is reopened in a fresh browser context: in the same
// one, the workspace still holds the original and may keep showing it.
test.describe.serial("A saved highlight", () => {
  test.describe.configure({ timeout: 120_000 });
  let savedFile = "";

  test("is saved from the viewer", async ({ page }, testInfo) => {
    await openForAnnotating(page, CANVAS_PDF);
    await highlightFirstLine(page);
    const saved = await saveAndDownload(page, testInfo);
    expect(savedAnnotations(saved).map((a) => a.subtype)).toEqual([
      "Highlight",
    ]);
    savedFile = testInfo.outputPath("viewer-download.pdf");
  });

  test("is kept when the opened file is downloaded again", async ({
    page,
  }, testInfo) => {
    await openInViewer(page, savedFile);
    const again = await downloadViewerPdf(page, testInfo, "reopened.pdf");
    expect(savedAnnotations(again).map((a) => a.subtype)).toEqual([
      "Highlight",
    ]);
  });

  test("is drawn when the file is opened again", async ({ page }) => {
    test.fixme(
      true,
      "About one open in three draws the saved highlight as a bare outline (seen in Chromium and WebKit), though the file's appearance stream is the same each time.",
    );
    await openInViewer(page, savedFile);
    await expect
      .poll(() => firstLineYellowness(page))
      .toBeGreaterThan(HIGHLIGHTED);
  });
});

test("A4 matches the canvas fixture's page", async () => {
  const canvas = await PDFDocument.load(fs.readFileSync(CANVAS_PDF));
  expect(canvas.getPage(0).getSize()).toEqual(A4);
});
