import path from "node:path";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import type { Locator, Page } from "@playwright/test";
import { openInTextEditor } from "@editor/tests/helpers/pdf-text-editor";
import { PDFName, PDFNumber, PDFRawStream } from "@cantoo/pdf-lib";
import {
  downloadViewerPdf,
  FIXTURES,
  viewerPage,
} from "@editor/tests/helpers/viewer";
import {
  chooseAnnotationTool,
  dragOnPage,
  openForAnnotating,
} from "@editor/tests/helpers/viewer-annotations";
import { uploadFiles } from "@editor/tests/helpers/ui-helpers";

/** Text shows on the page as it is typed, with no extra click into the box. */

const CANVAS_PDF = path.join(FIXTURES, "annotation-canvas-sample.pdf");
const PARAGRAPH_PDF = path.join(FIXTURES, "paragraph-sample.pdf");

test("PDF text editor: typing straight after placing a box replaces its placeholder", async ({
  page,
}) => {
  await openInTextEditor(page, PARAGRAPH_PDF);
  await page.getByTestId("pdf-editor-add-text").click();
  await page
    .getByTestId("pdf-editor-page-0")
    .click({ position: { x: 150, y: 300 } });
  const run = page.locator('[data-testid^="pdf-editor-run-p0-new-"]');
  await expect(run).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("New text");

  await page.keyboard.type("Hello there");
  await expect(run).toHaveText("Hello there");
});

test("Annotate: typing straight after drawing a text box replaces its placeholder", async ({
  page,
}) => {
  await openForAnnotating(page, CANVAS_PDF);
  await chooseAnnotationTool(page, "Text box");
  await dragOnPage(page, { x: 100, y: 400 }, { x: 400, y: 300 });
  const editor = viewerPage(page, 0).locator('[contenteditable="true"]');
  await expect(editor).toBeFocused();

  await page.keyboard.type("Hello there");
  await expect(editor).toHaveText("Hello there");
});

test.describe("Add Text: the side panel redraws the text just placed", () => {
  // The page's own images are blobs too; only annotations sit in this wrapper.
  const stamps = (page: Page) =>
    viewerPage(page, 0).locator('[data-no-interaction] img[src^="blob:"]');
  const field = (page: Page) =>
    page.getByRole("textbox", { name: "Text content" });

  async function placeText(page: Page, text: string): Promise<Locator> {
    await page.goto("/add-text");
    await expect(page.getByTestId("files-button")).toBeVisible({
      timeout: 30_000,
    });
    await uploadFiles(page, CANVAS_PDF);
    await expect(viewerPage(page, 0)).toBeVisible({ timeout: 30_000 });
    await field(page).fill(text);
    const box = (await viewerPage(page, 0).boundingBox())!;
    const before = await stamps(page).count();
    await expect(
      page.getByRole("button", { name: "Pause placement" }),
    ).toBeVisible();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
    await expect(stamps(page)).toHaveCount(before + 1);
    return stamps(page).nth(before);
  }

  const widthOf = async (stamp: Locator) =>
    (await stamp.boundingBox())?.width ?? 0;

  test("typing more widens the same text, and undo removes it in one step", async ({
    page,
  }) => {
    const stamp = await placeText(page, "Hi");
    const count = await stamps(page).count();
    const short = (await stamp.boundingBox())!;

    await field(page).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" there, everyone", { delay: 40 });
    await expect
      .poll(async () => {
        const long = await stamps(page).last().boundingBox();
        return (
          long !== null &&
          long.width > short.width * 2 &&
          Math.abs(long.x - short.x) < 2 &&
          Math.abs(long.y - short.y) < 2
        );
      })
      .toBe(true);
    await expect(stamps(page)).toHaveCount(count);
    await expect(field(page)).toBeFocused();
    await expect(page.getByText("Annotation deleted")).toHaveCount(0);

    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(stamps(page)).toHaveCount(count - 1);
  });

  test("the redrawn text stays visible when the PDF engine is slow", async ({
    page,
  }) => {
    await page.addInitScript((delay) => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (
        this: Worker,
        ...args: unknown[]
      ) {
        setTimeout(() => Reflect.apply(send, this, args), delay);
      } as typeof send;
    }, 80);
    const short = (await (await placeText(page, "Hi")).boundingBox())!;

    await field(page).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" there, everyone", { delay: 40 });
    await expect
      .poll(() => widthOf(stamps(page).last()))
      .toBeGreaterThan(short.width * 3);
    await expect(stamps(page)).toHaveCount(1);
  });

  test("text that shrank to fit the page grows back once it is shorter", async ({
    page,
  }) => {
    const stamp = await placeText(page, "Hi");
    const placed = (await stamp.boundingBox())!;
    const height = async () =>
      (await stamps(page).last().boundingBox())?.height ?? 0;

    await field(page).click();
    await field(page).fill("A line far too long for the page ".repeat(6));
    await expect.poll(height).toBeLessThan(placed.height * 0.8);
    await field(page).fill("Hi");
    await expect
      .poll(async () => Math.abs((await height()) - placed.height))
      .toBeLessThan(1);
  });

  test("Apply straight after typing saves only the latest text", async ({
    page,
  }, testInfo) => {
    await placeText(page, "Hi");
    await field(page).click();
    await field(page).fill("Hi there, everyone");
    await page.getByRole("button", { name: "Apply Text" }).click();
    // The settings are disabled while Apply runs. Counting stamps cannot tell
    // when it is done: the applied text stays, as a locked annotation.
    await expect(field(page)).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByText("Could not apply")).toHaveCount(0);

    const saved = await downloadViewerPdf(page, testInfo);
    const images = saved.context
      .enumerateIndirectObjects()
      .flatMap(([, object]) =>
        object instanceof PDFRawStream &&
        object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")
          ? [object.dict.lookup(PDFName.of("Width"), PDFNumber).asNumber()]
          : [],
      );
    // A transparency mask is an image too, as wide as the text it belongs to.
    expect(images).not.toHaveLength(0);
    expect(Math.min(...images)).toBeGreaterThan(200); // "Hi" is under 100
  });

  test("a second click places a second text, and only that one changes", async ({
    page,
  }) => {
    const first = await placeText(page, "First");
    const count = await stamps(page).count();
    const firstBox = (await first.boundingBox())!;
    const box = (await viewerPage(page, 0).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.8);
    await expect(stamps(page)).toHaveCount(count + 1);

    await field(page).click();
    await field(page).fill("Second and longer");
    await expect
      .poll(() => widthOf(stamps(page).last()))
      .toBeGreaterThan(firstBox.width * 1.5);
    await expect(stamps(page)).toHaveCount(count + 1);
    expect(await first.boundingBox()).toEqual(firstBox);
  });
});
