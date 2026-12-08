import fs from "node:fs";
import path from "node:path";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFString,
} from "@cantoo/pdf-lib";
import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

/**
 * Viewer helpers that read only what the user sees: page elements, the page
 * bar and screen pixels. They never reach into the PDF engine's own DOM or
 * state, so the same specs hold across engine upgrades.
 */

export const FIXTURES = path.join(import.meta.dirname, "../test-fixtures");

/** Six pages, a nested outline and two attachments: generate-viewer-navigation-sample.mjs. */
export const NAVIGATION_PDF = path.join(
  FIXTURES,
  "viewer-navigation-sample.pdf",
);

/** One page, a red and a blue box, each in its own layer: generate-viewer-navigation-sample.mjs. */
export const LAYERS_PDF = path.join(FIXTURES, "layers-sample.pdf");

/** Four pages reached by a GoTo action, an untitled bookmark, a named
 * destination and a web link: generate-viewer-navigation-sample.mjs. */
export const OUTLINE_PDF = path.join(FIXTURES, "viewer-outline-sample.pdf");

/** Red and blue boxes in a "Shapes" group, and a green box hidden by default:
 * generate-viewer-navigation-sample.mjs. */
export const NESTED_LAYERS_PDF = path.join(
  FIXTURES,
  "layers-nested-sample.pdf",
);

/** LAYERS_PDF behind LOCKED_LAYERS_PASSWORD: generate-viewer-navigation-sample.mjs. */
export const LOCKED_LAYERS_PDF = path.join(
  FIXTURES,
  "layers-locked-sample.pdf",
);
export const LOCKED_LAYERS_PASSWORD = "layers-test";

/** A portfolio of a one-page PDF and a zip: generate-viewer-navigation-sample.mjs. */
export const PORTFOLIO_PDF = path.join(FIXTURES, "viewer-portfolio-sample.pdf");

/** The colour filling the top half of each page of NAVIGATION_PDF and
 * OUTLINE_PDF; the portfolio's PDF member is filled with the third. */
export const PAGE_COLOURS: readonly Rgb[] = [
  [220, 40, 40],
  [240, 150, 20],
  [40, 170, 60],
  [20, 160, 170],
  [40, 70, 220],
  [150, 50, 190],
];

export type Rgb = readonly [number, number, number];

/** A part of an element, as fractions of its width and height. */
export interface Fraction {
  x: number;
  y: number;
  width: number;
  height: number;
}

const TOP_HALF: Fraction = { x: 0.1, y: 0.1, width: 0.8, height: 0.3 };

/** Loads a PDF through the file input and waits for its first page. */
export async function openInViewer(page: Page, file: string): Promise<void> {
  // Not /read: reading collapses the workbench bar the panels are toggled from.
  await page.goto("/");
  await page.locator('[data-testid="file-input"]').first().setInputFiles(file);
  await expect(viewerPage(page, 0)).toBeVisible({ timeout: 30_000 });
}

/** Loads a password-protected PDF and answers the unlock prompt. */
export async function openLockedInViewer(
  page: Page,
  file: string,
  password: string,
): Promise<void> {
  await page.goto("/");
  await page.locator('[data-testid="file-input"]').first().setInputFiles(file);
  const dialog = page.getByRole("dialog");
  // The field can be filled before the dialog is ready to take it.
  await expect(async () => {
    await dialog.getByLabel("Password to open", { exact: true }).fill(password);
    await expect(
      dialog.getByRole("button", { name: "Open PDF", exact: true }),
    ).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByRole("button", { name: "Open PDF", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(viewerPage(page, 0)).toBeVisible({ timeout: 30_000 });
}

/** A page of the open document, counted from 0. */
export function viewerPage(page: Page, index: number): Locator {
  return page.locator(`[data-page-index="${index}"]`).first();
}

/** The page bar's page number box. */
export function pageNumberInput(page: Page): Locator {
  return page.getByRole("textbox", { name: "Page number" }).first();
}

export async function expectCurrentPage(
  page: Page,
  pageNumber: number,
): Promise<void> {
  await expect(pageNumberInput(page)).toHaveValue(String(pageNumber), {
    timeout: 10_000,
  });
}

interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where `part` of an element is on screen, or null while it is not laid out. */
async function clipOf(target: Locator, part: Fraction): Promise<Clip | null> {
  if ((await target.count()) === 0) return null;
  const box = await target.boundingBox();
  if (!box) return null;
  return {
    x: box.x + box.width * part.x,
    y: box.y + box.height * part.y,
    width: Math.max(1, box.width * part.width),
    height: Math.max(1, box.height * part.height),
  };
}

function isInsideWindow(page: Page, clip: Clip): boolean {
  const size = page.viewportSize();
  if (!size) return true;
  return (
    clip.x >= 0 &&
    clip.y >= 0 &&
    clip.x + clip.width <= size.width &&
    clip.y + clip.height <= size.height
  );
}

/** The average colour of part of an element, as the screen shows it. */
export async function averageColour(
  page: Page,
  target: Locator,
  part: Fraction = { x: 0, y: 0, width: 1, height: 1 },
): Promise<Rgb> {
  const clip = await clipOf(target, part);
  if (!clip) throw new Error("Element has no bounding box");
  return colourOfClip(page, clip);
}

async function colourOfClip(page: Page, clip: Clip): Promise<Rgb> {
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    // Not OffscreenCanvas: Playwright's WebKit build on Windows lacks it.
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      sum[0] += pixels[i];
      sum[1] += pixels[i + 1];
      sum[2] += pixels[i + 2];
    }
    const count = pixels.length / 4;
    return sum.map((value) => Math.round(value / count)) as [
      number,
      number,
      number,
    ];
  }, png);
}

/** Largest channel difference between two colours. */
export function colourDistance(a: Rgb, b: Rgb): number {
  return Math.max(...a.map((value, i) => Math.abs(value - b[i])));
}

/**
 * Waits until part of an element shows `colour`. The tolerance covers
 * anti-aliasing and colour management, not a different colour: the fixture
 * colours sit far further apart than this.
 */
export async function expectColour(
  page: Page,
  target: Locator,
  colour: Rgb,
  part: Fraction = TOP_HALF,
  tolerance = 30,
): Promise<void> {
  await expect
    .poll(
      async () => {
        // Not laid out yet, or still scrolling into view: poll again.
        const clip = await clipOf(target, part);
        if (!clip || !isInsideWindow(page, clip))
          return Number.POSITIVE_INFINITY;
        return colourDistance(await colourOfClip(page, clip), colour);
      },
      { timeout: 20_000, message: `expected colour ${colour.join(",")}` },
    )
    .toBeLessThanOrEqual(tolerance);
}

/** Waits until a NAVIGATION_PDF page has drawn its own colour band. */
export async function expectNavigationPageDrawn(
  page: Page,
  index: number,
): Promise<void> {
  await expectColour(page, viewerPage(page, index), PAGE_COLOURS[index]);
}

/**
 * Downloads the open document from the workbench bar and parses it, so a
 * spec can check what the viewer actually wrote rather than what it shows.
 */
export async function downloadViewerPdf(
  page: Page,
  testInfo: TestInfo,
  name = "viewer-download.pdf",
): Promise<PDFDocument> {
  const downloading = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const target = testInfo.outputPath(name);
  await (await downloading).saveAs(target);
  return PDFDocument.load(fs.readFileSync(target));
}

/** Whether most of an element's area is inside the window. */
export async function isMostlyInView(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const visible =
      Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
    return rect.height > 0 && visible / rect.height > 0.5;
  });
}

/** An annotation as a saved PDF stores it, flattened to plain values. */
export interface SavedAnnotation {
  subtype: string;
  rect: number[];
  colour?: number[];
  interiorColour?: number[];
  contents?: string;
  quadPoints?: number[];
  vertices?: number[];
  line?: number[];
  lineEndings?: string[];
  inkList?: number[][];
}

/** The annotations a saved page carries, links excluded. */
export function savedAnnotations(
  doc: PDFDocument,
  pageIndex = 0,
): SavedAnnotation[] {
  const annots = doc.getPage(pageIndex).node.Annots();
  if (!annots) return [];
  const numbers = (value: PDFObject | undefined): number[] | undefined =>
    value instanceof PDFArray
      ? value
          .asArray()
          .map((item) => (doc.context.lookup(item) as PDFNumber).asNumber())
      : undefined;
  return annots
    .asArray()
    .map((ref) => doc.context.lookup(ref, PDFDict))
    .map((dict) => {
      const get = (key: string) => dict.lookup(PDFName.of(key));
      const contents = get("Contents");
      const endings = get("LE");
      const ink = get("InkList");
      return {
        subtype: (get("Subtype") as PDFName).decodeText(),
        rect: numbers(get("Rect")) ?? [],
        colour: numbers(get("C")),
        interiorColour: numbers(get("IC")),
        contents:
          contents instanceof PDFString || contents instanceof PDFHexString
            ? contents.decodeText()
            : undefined,
        quadPoints: numbers(get("QuadPoints")),
        vertices: numbers(get("Vertices")),
        line: numbers(get("L")),
        lineEndings:
          endings instanceof PDFArray
            ? endings.asArray().map((item) => (item as PDFName).decodeText())
            : undefined,
        inkList:
          ink instanceof PDFArray
            ? ink
                .asArray()
                .map((stroke) => numbers(doc.context.lookup(stroke)) ?? [])
            : undefined,
      };
    })
    .filter(
      (annotation) =>
        annotation.subtype !== "Link" && annotation.subtype !== "Popup",
    );
}

/** The colour the screen shows in a 2 by 2 pixel square around a point. */
export async function screenColourAt(
  page: Page,
  x: number,
  y: number,
): Promise<Rgb> {
  return colourOfClip(page, { x: x - 1, y: y - 1, width: 2, height: 2 });
}
