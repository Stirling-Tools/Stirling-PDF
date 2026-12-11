import type { PDFDocument } from "@cantoo/pdf-lib";
import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import {
  downloadViewerPdf,
  openInViewer,
  viewerPage,
} from "@editor/tests/helpers/viewer";

/**
 * Drawing on viewer pages in PDF page points, and saving what was drawn.
 * Specs state positions the way the saved file does (origin bottom left), so
 * a check compares like with like whatever the zoom.
 */

export interface PagePoint {
  x: number;
  y: number;
}

export interface PageSize {
  width: number;
  height: number;
}

export const A4: PageSize = { width: 595, height: 842 };

/** Allowed drift, in points, between where a mark was made and where it was saved. */
export const SLACK = 8;

/** Opens a PDF and switches the viewer to the Annotate tool. */
export async function openForAnnotating(
  page: Page,
  file: string,
): Promise<void> {
  await openInViewer(page, file);
  await page.getByRole("button", { name: "Annotate", exact: true }).click();
  await expect(page).toHaveURL(/\/annotate$/);
}

export async function chooseAnnotationTool(
  page: Page,
  name: string,
): Promise<void> {
  const button = page.getByRole("button", { name, exact: true });
  await button.click();
  await expect(button).toHaveAttribute("data-variant", "filled");
}

type Box = NonNullable<Awaited<ReturnType<Locator["boundingBox"]>>>;

/**
 * The page's box once it has stopped moving. After a tool is chosen the page
 * can still be sliding sideways as the panels settle, and a point measured
 * then lands off target.
 */
async function settledBox(page: Page, target: Locator): Promise<Box> {
  let last: Box | null = null;
  await expect
    .poll(async () => {
      const previous = last;
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
      last = await target.boundingBox();
      return (
        previous !== null &&
        last !== null &&
        previous.x === last.x &&
        previous.y === last.y &&
        previous.width === last.width
      );
    })
    .toBe(true);
  return last!;
}

/** Screen position of a point given in page points. */
export async function pageToScreen(
  page: Page,
  point: PagePoint,
  pageIndex = 0,
  size: PageSize = A4,
): Promise<PagePoint> {
  const box = await settledBox(page, viewerPage(page, pageIndex));
  return {
    x: box.x + (point.x / size.width) * box.width,
    y: box.y + ((size.height - point.y) / size.height) * box.height,
  };
}

export async function dragOnPage(
  page: Page,
  from: PagePoint,
  to: PagePoint,
  pageIndex = 0,
  size: PageSize = A4,
): Promise<void> {
  const start = await pageToScreen(page, from, pageIndex, size);
  const end = await pageToScreen(page, to, pageIndex, size);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
}

export async function clickOnPage(
  page: Page,
  point: PagePoint,
  clickCount = 1,
  pageIndex = 0,
  size: PageSize = A4,
): Promise<void> {
  const screen = await pageToScreen(page, point, pageIndex, size);
  await page.mouse.click(screen.x, screen.y, { clickCount });
}

export function saveChangesButton(page: Page) {
  return page
    .getByRole("button", { name: "Save Changes", exact: true })
    .first();
}

/** Saves the annotation edits, then downloads and parses the document. */
export async function saveAndDownload(
  page: Page,
  testInfo: TestInfo,
): Promise<PDFDocument> {
  const save = saveChangesButton(page);
  await expect(save).toBeEnabled({ timeout: 15_000 });
  await save.click();
  await expect(save).toBeDisabled({ timeout: 20_000 });
  return downloadViewerPdf(page, testInfo);
}

/** Points of a flat [x1, y1, x2, y2, ...] list. */
export function pairs(flat: number[]): PagePoint[] {
  const points: PagePoint[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2)
    points.push({ x: flat[i], y: flat[i + 1] });
  return points;
}

export function expectNear(
  actual: number,
  expected: number,
  label: string,
): void {
  expect(
    Math.abs(actual - expected),
    `${label}: ${actual} vs ${expected}`,
  ).toBeLessThanOrEqual(SLACK);
}

export function expectPointNear(
  actual: PagePoint | undefined,
  expected: PagePoint,
  label: string,
): void {
  expect(actual, label).toBeDefined();
  expectNear(actual!.x, expected.x, `${label} x`);
  expectNear(actual!.y, expected.y, `${label} y`);
}

/** Checks a saved rectangle [x1, y1, x2, y2] matches the dragged one, give or take SLACK. */
export function expectRectAround(
  rect: number[],
  from: PagePoint,
  to: PagePoint,
): void {
  const [x1, y1, x2, y2] = rect;
  expectNear(Math.min(x1, x2), Math.min(from.x, to.x), "left");
  expectNear(Math.max(x1, x2), Math.max(from.x, to.x), "right");
  expectNear(Math.min(y1, y2), Math.min(from.y, to.y), "bottom");
  expectNear(Math.max(y1, y2), Math.max(from.y, to.y), "top");
}
