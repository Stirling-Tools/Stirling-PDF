import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  FIXTURES,
  savedAnnotations,
  screenColourAt,
  type SavedAnnotation,
} from "@editor/tests/helpers/viewer";
import {
  SLACK,
  chooseAnnotationTool,
  clickOnPage,
  dragOnPage,
  expectNear,
  expectPointNear,
  expectRectAround,
  openForAnnotating,
  pageToScreen,
  pairs,
  saveAndDownload,
  type PagePoint,
} from "@editor/tests/helpers/viewer-annotations";

/**
 * Each annotation tool, used by hand on a blank page, saved and downloaded:
 * the PDF must hold an annotation of the tool's type where it was drawn, in
 * page points. Positions are checked against the fixture's own geometry, so
 * a change in how the viewer maps screen to page shows up as a failure.
 */

const CANVAS_PDF = path.join(FIXTURES, "annotation-canvas-sample.pdf");
// Baselines and size from generate-annotation-canvas-sample.mjs.
const TEXT_LEFT = 60;
const FONT_SIZE = 24;
const baseline = (line: number) => 780 - line * 50;

const openCanvas = (page: Page) => openForAnnotating(page, CANVAS_PDF);

/** Saves the edits and returns the annotations of the downloaded file. */
async function saveAndRead(
  page: Page,
  testInfo: TestInfo,
): Promise<SavedAnnotation[]> {
  return savedAnnotations(await saveAndDownload(page, testInfo));
}

/** A "#rrggbb" colour as the 0-1 components a PDF stores. */
function components(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/** What the screen shows halfway between two page points, as 0-1 components. */
async function drawnColourBetween(
  page: Page,
  a: PagePoint,
  b: PagePoint,
): Promise<number[]> {
  const middle = await pageToScreen(page, {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  return (await screenColourAt(page, middle.x, middle.y)).map(
    (value) => value / 255,
  );
}

/** The saved colour is the one the user saw while drawing. */
function expectSavedAsDrawn(
  saved: number[] | undefined,
  drawn: number[],
): void {
  const message = `drawn ${JSON.stringify(drawn)}, saved ${JSON.stringify(saved)}`;
  expect(saved, message).toHaveLength(3);
  drawn.forEach((value, i) =>
    expect(Math.abs(saved![i] - value), message).toBeLessThan(0.16),
  );
}

function expectColourNear(actual: number[] | undefined, hex: string): void {
  const message = `colour ${hex}, saved ${JSON.stringify(actual)}`;
  expect(actual, message).toHaveLength(3);
  components(hex).forEach((value, i) =>
    expect(Math.abs(actual![i] - value), message).toBeLessThan(0.02),
  );
}

test.describe("Annotation tools save what was drawn", () => {
  test.describe.configure({ timeout: 120_000 });

  const MARKUP = [
    { tool: "Highlight", subtype: "Highlight", line: 0, colour: "#ffd54f" }, // theme-allow-color ink written into the PDF
    { tool: "Underline", subtype: "Underline", line: 1, colour: "#ffb300" }, // theme-allow-color ink written into the PDF
    { tool: "Strikeout", subtype: "StrikeOut", line: 2, colour: "#e53935" }, // theme-allow-color ink written into the PDF
    { tool: "Squiggly", subtype: "Squiggly", line: 3, colour: "#00acc1" }, // theme-allow-color ink written into the PDF
  ];
  for (const { tool, subtype, line, colour } of MARKUP) {
    test(`${tool} marks the selected line of text`, async ({
      page,
    }, testInfo) => {
      await openCanvas(page);
      await chooseAnnotationTool(page, tool);
      const y = baseline(line) + FONT_SIZE * 0.35;
      await dragOnPage(page, { x: TEXT_LEFT + 2, y }, { x: 300, y });

      const annotations = await saveAndRead(page, testInfo);
      expect(annotations.map((a) => a.subtype)).toEqual([subtype]);
      expectColourNear(annotations[0].colour, colour);
      const corners = pairs(annotations[0].quadPoints ?? []);
      expect(corners.length).toBeGreaterThanOrEqual(4);
      const ys = corners.map((point) => point.y);
      // The quads cover this line's glyphs and reach neither neighbour's.
      expect(Math.min(...ys)).toBeGreaterThan(baseline(line + 1) + FONT_SIZE);
      expect(Math.min(...ys)).toBeLessThanOrEqual(baseline(line) + 2);
      expect(Math.max(...ys)).toBeGreaterThanOrEqual(
        baseline(line) + FONT_SIZE * 0.6,
      );
      expect(Math.max(...ys)).toBeLessThan(baseline(line - 1));
      expectNear(
        Math.min(...corners.map((point) => point.x)),
        TEXT_LEFT,
        "left edge",
      );
    });
  }

  for (const { tool, colour } of [
    { tool: "Pen", colour: "#1f2933" }, // theme-allow-color ink written into the PDF
    { tool: "Freehand Highlighter", colour: "#ffd54f" }, // theme-allow-color ink written into the PDF
  ]) {
    test(`${tool} saves the stroke it drew`, async ({ page }, testInfo) => {
      await openCanvas(page);
      await chooseAnnotationTool(page, tool);
      const from = { x: 120, y: 300 };
      const to = { x: 420, y: 200 };
      await dragOnPage(page, from, to);

      const annotations = await saveAndRead(page, testInfo);
      expect(annotations.map((a) => a.subtype)).toEqual(["Ink"]);
      expectColourNear(annotations[0].colour, colour);
      const strokes = annotations[0].inkList ?? [];
      expect(strokes).toHaveLength(1);
      const points = pairs(strokes[0]);
      expect(points.length).toBeGreaterThanOrEqual(3);
      expectPointNear(points[0], from, "stroke start");
      expectPointNear(points[points.length - 1], to, "stroke end");
    });
  }

  for (const shape of ["Square", "Circle"]) {
    test(`${shape} is hollow and sits where it was dragged`, async ({
      page,
    }, testInfo) => {
      await openCanvas(page);
      await chooseAnnotationTool(page, shape);
      const from = { x: 100, y: 400 };
      const to = { x: 300, y: 250 };
      await dragOnPage(page, from, to);

      const annotations = await saveAndRead(page, testInfo);
      expect(annotations.map((a) => a.subtype)).toEqual([shape]);
      expectRectAround(annotations[0].rect, from, to);
      expectColourNear(annotations[0].colour, "#000000");
      expect(annotations[0].interiorColour ?? []).toEqual([]);
    });
  }

  test("Line drawn by dragging keeps its end points", async ({
    page,
  }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Line");
    const from = { x: 100, y: 420 };
    const to = { x: 400, y: 300 };
    await dragOnPage(page, from, to);
    const drawn = await drawnColourBetween(page, from, to);

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype)).toEqual(["Line"]);
    const [start, end] = pairs(annotations[0].line ?? []);
    expectPointNear(start, from, "start");
    expectPointNear(end, to, "end");
    expectSavedAsDrawn(annotations[0].colour, drawn);
    expect(
      (annotations[0].lineEndings ?? []).filter((ending) => ending !== "None"),
    ).toEqual([]);
  });

  test("Arrow drawn click then click ends in an arrowhead", async ({
    page,
  }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Arrow");
    const from = { x: 100, y: 420 };
    const to = { x: 400, y: 300 };
    await clickOnPage(page, from);
    await clickOnPage(page, to);
    const drawn = await drawnColourBetween(page, from, to);

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype)).toEqual(["Line"]);
    const [start, end] = pairs(annotations[0].line ?? []);
    expectPointNear(start, from, "start");
    expectPointNear(end, to, "end");
    expect(
      annotations[0].lineEndings?.some((ending) => /Arrow/.test(ending)),
    ).toBe(true);
    expectSavedAsDrawn(annotations[0].colour, drawn);
  });

  for (const { tool, subtype } of [
    { tool: "Polyline", subtype: "PolyLine" },
    { tool: "Polygon", subtype: "Polygon" },
  ]) {
    test(`${tool} keeps the points clicked`, async ({ page }, testInfo) => {
      await openCanvas(page);
      await chooseAnnotationTool(page, tool);
      const points = [
        { x: 120, y: 420 },
        { x: 320, y: 400 },
        { x: 260, y: 220 },
      ];
      await clickOnPage(page, points[0]);
      await clickOnPage(page, points[1]);
      await clickOnPage(page, points[2], 2);

      const annotations = await saveAndRead(page, testInfo);
      expect(annotations.map((a) => a.subtype)).toEqual([subtype]);
      const vertices = pairs(annotations[0].vertices ?? []);
      expect(vertices.length).toBeGreaterThanOrEqual(3);
      points.forEach((point, index) =>
        expectPointNear(vertices[index], point, `vertex ${index}`),
      );
    });
  }

  test("Text box saves the text typed into it", async ({ page }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Text box");
    const from = { x: 150, y: 320 };
    const to = { x: 400, y: 260 };
    await dragOnPage(page, from, to);
    await clickOnPage(page, { x: from.x + 30, y: from.y - 20 }, 2);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Text box words");
    await page.keyboard.press("Escape");

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype)).toEqual(["FreeText"]);
    expect(annotations[0].contents).toBe("Text box words");
    expectRectAround(annotations[0].rect, from, to);
  });

  test("Note keeps its text after being edited", async ({ page }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Note");
    const at = { x: 150, y: 300 };
    await clickOnPage(page, at);
    await clickOnPage(page, { x: at.x + 20, y: at.y - 20 }, 2);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Note words");
    await page.keyboard.press("Escape");

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype)).toEqual(["FreeText"]);
    expect(annotations[0].contents).toBe("Note words");
    // A note is placed centred on the click.
    const [x1, y1, x2, y2] = annotations[0].rect;
    expectPointNear({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, at, "centre");
  });

  test("Comment pins a note with its text to the line", async ({
    page,
  }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Comment");
    const at = { x: TEXT_LEFT + 20, y: baseline(4) + FONT_SIZE * 0.35 };
    await clickOnPage(page, at);
    const composer = page.getByPlaceholder("Add comment...");
    await expect(composer).toBeFocused();
    await page.keyboard.type("Comment words");
    await page.keyboard.press("Enter");
    await expect(composer).toBeHidden();

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype)).toEqual(["Text"]);
    expect(annotations[0].contents).toBe("Comment words");
    const [x1, y1, x2, y2] = annotations[0].rect;
    expect(Math.min(x1, x2)).toBeLessThanOrEqual(at.x + SLACK);
    expect(Math.max(x1, x2)).toBeGreaterThanOrEqual(at.x - SLACK);
    expect(Math.min(y1, y2)).toBeLessThanOrEqual(at.y + SLACK);
    expect(Math.max(y1, y2)).toBeGreaterThanOrEqual(at.y - SLACK);
  });

  test("Add Image stamps the picture centred on the click", async ({
    page,
  }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Add Image");
    await page
      .locator('input[type="file"][accept="image/*,.svg"]')
      .setInputFiles(path.join(FIXTURES, "sample.png"));
    const at = { x: 300, y: 300 };
    const screen = await pageToScreen(page, at);
    await page.mouse.move(screen.x, screen.y);
    // The picture follows the pointer once the tool is ready to place it.
    await expect(page.locator('[style*="data:image"]').first()).toBeVisible();
    await page.mouse.click(screen.x, screen.y);

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype)).toEqual(["Stamp"]);
    const [x1, y1, x2, y2] = annotations[0].rect;
    expectPointNear({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, at, "centre");
    // sample.png is 400 by 300; the stamp keeps that shape.
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);
    expect(width).toBeGreaterThan(50);
    expect(width / height).toBeCloseTo(4 / 3, 1);
  });

  test("Insert Text puts a caret where the selection ends", async ({
    page,
  }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Insert Text");
    const y = baseline(4) + FONT_SIZE * 0.35;
    await dragOnPage(page, { x: TEXT_LEFT + 2, y }, { x: 200, y });

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype)).toEqual(["Caret"]);
    const [x1, y1, x2, y2] = annotations[0].rect;
    expect(Math.min(y1, y2)).toBeGreaterThan(baseline(4) - FONT_SIZE * 0.5);
    expect(Math.max(y1, y2)).toBeLessThan(baseline(3));
    expect(Math.max(x1, x2)).toBeGreaterThan(200 - FONT_SIZE);
  });

  test("Replace Text strikes the selection out and marks the insertion", async ({
    page,
  }, testInfo) => {
    await openCanvas(page);
    await chooseAnnotationTool(page, "Replace Text");
    const y = baseline(4) + FONT_SIZE * 0.35;
    await dragOnPage(page, { x: TEXT_LEFT + 2, y }, { x: 200, y });

    const annotations = await saveAndRead(page, testInfo);
    expect(annotations.map((a) => a.subtype).sort()).toEqual([
      "Caret",
      "StrikeOut",
    ]);
    const strikeOut = annotations.find((a) => a.subtype === "StrikeOut")!;
    const ys = pairs(strikeOut.quadPoints ?? []).map((point) => point.y);
    expect(Math.min(...ys)).toBeGreaterThan(baseline(4) - FONT_SIZE * 0.5);
    expect(Math.max(...ys)).toBeLessThan(baseline(3));
  });
});
