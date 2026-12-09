import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { openInTextEditor } from "@editor/tests/helpers/pdf-text-editor";
import { uploadFiles } from "@editor/tests/helpers/ui-helpers";
import type { Page } from "@playwright/test";
import fs from "fs";
import path from "path";
import type { EditorTestWindow } from "@editor/tests/stubbed/editorTestTypes";

// A screenshot tool leaves a bitmap and no text on the system clipboard. These
// put a real PNG there and press the real shortcut, so the browser decides
// which element gets the paste event, as it does for a user.

const SAMPLE = path.join(
  import.meta.dirname,
  "../../../../../public/samples/Sample.pdf",
);
const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);
const PNG_BASE64 = fs
  .readFileSync(path.join(import.meta.dirname, "../test-fixtures/sample.png"))
  .toString("base64");

// Clipboard permissions are a Chromium feature.
test.skip(
  ({ browserName }) => browserName !== "chromium",
  "clipboard permissions are Chromium-only",
);

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

async function copyImageToClipboard(page: Page): Promise<void> {
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await navigator.clipboard.write([
      new ClipboardItem({
        "image/png": new Blob([bytes], { type: "image/png" }),
      }),
    ]);
  }, PNG_BASE64);
}

interface ImageState {
  count: number;
  selectedId: string | null;
}

async function imageState(page: Page): Promise<ImageState> {
  return page.evaluate(() => {
    const s = (window as unknown as EditorTestWindow).__editor_store;
    const count = s.doc
      .loadedPages()
      .reduce((n: number, p) => n + p.images.length, 0);
    const ids = s.selection.value.imageIds;
    return { count, selectedId: ids.length === 1 ? ids[0] : null };
  });
}

async function openEditor(page: Page): Promise<number> {
  await openInTextEditor(page, SAMPLE);
  await expect(page.getByTestId("pdf-editor-page-0")).toBeVisible({
    timeout: 60_000,
  });
  await page.waitForTimeout(1500);
  return (await imageState(page)).count;
}

test.describe("text editor: paste an image from the clipboard", () => {
  test("Ctrl+V puts the image on the page, selected, to move and resize", async ({
    page,
  }) => {
    const before = await openEditor(page);
    await copyImageToClipboard(page);
    await page.keyboard.press("Control+V");

    await expect
      .poll(async () => (await imageState(page)).count)
      .toBe(before + 1);
    const { selectedId } = await imageState(page);
    expect(selectedId).not.toBeNull();

    const handle = page.getByTestId(`pdf-editor-image-${selectedId}`);
    await expect(handle).toBeVisible();
    const start = (await handle.boundingBox())!;

    // Move: drag from the middle.
    await page.mouse.move(
      start.x + start.width / 2,
      start.y + start.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      start.x + start.width / 2 + 60,
      start.y + start.height / 2 + 40,
      { steps: 8 },
    );
    await page.mouse.up();
    await expect
      .poll(async () => (await handle.boundingBox())!.x)
      .toBeGreaterThan(start.x + 40);
    const moved = (await handle.boundingBox())!;

    // Resize: drag the bottom-right corner handle outwards.
    await page.mouse.move(moved.x + moved.width, moved.y + moved.height);
    await page.mouse.down();
    await page.mouse.move(
      moved.x + moved.width + 50,
      moved.y + moved.height + 50,
      { steps: 8 },
    );
    await page.mouse.up();
    await expect
      .poll(async () => (await handle.boundingBox())!.width)
      .toBeGreaterThan(moved.width + 20);
  });

  test("a caret inside a text run keeps the browser's own paste", async ({
    page,
  }) => {
    const before = await openEditor(page);
    await page.locator('[data-testid^="pdf-editor-run-"]').first().click();
    const caretInRun = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.isContentEditable,
    );
    expect(caretInRun).toBe(true);
    await copyImageToClipboard(page);
    await page.keyboard.press("Control+V");
    await page.waitForTimeout(1000);
    expect((await imageState(page)).count).toBe(before);
    const imgInRun = await page.evaluate(
      () => !!document.querySelector('[data-testid^="pdf-editor-run-"] img'),
    );
    expect(imgInRun).toBe(false);
  });

  test("right-click Paste puts the image where the menu opened", async ({
    page,
  }) => {
    const before = await openEditor(page);
    await copyImageToClipboard(page);
    const pageBox = (await page
      .getByTestId("pdf-editor-page-0")
      .boundingBox())!;
    // Upper left of the page, on screen and clear of the sample's text.
    const at = { x: pageBox.x + 250, y: pageBox.y + 250 };
    await page.mouse.click(at.x, at.y, { button: "right" });
    await page.getByTestId("pdf-editor-context-paste").click();

    await expect
      .poll(async () => (await imageState(page)).count)
      .toBe(before + 1);
    const { selectedId } = await imageState(page);
    const box = (await page
      .getByTestId(`pdf-editor-image-${selectedId}`)
      .boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - at.x)).toBeLessThan(5);
    expect(Math.abs(box.y + box.height / 2 - at.y)).toBeLessThan(5);
  });
});

test.describe("Add Image tool: paste an image from the clipboard", () => {
  test("Ctrl+V loads the clipboard image, which then places on the page", async ({
    page,
  }) => {
    await page.goto("/add-image");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, SAMPLE_PDF);
    await expect(page.getByText(/paste an image with Ctrl\+V/)).toBeVisible();
    const preview = page.getByAltText("Current image signature");
    await expect(preview).toHaveCount(0);

    await copyImageToClipboard(page);
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+V");

    await expect(preview).toBeVisible();
    await expect(page.getByText("image.png")).toBeVisible();

    const undo = page.getByRole("button", { name: "Undo" });
    await expect(undo).toBeDisabled();
    // Placement can settle into paused a moment after the image loads, as it
    // does after a picked file, so resume it whenever it shows.
    const resume = page.getByRole("button", { name: "Resume placement" });
    const pageBox = (await page
      .locator('[data-page-index="0"]')
      .first()
      .boundingBox())!;
    await expect(async () => {
      if (await resume.isVisible()) await resume.click();
      await page.mouse.click(
        pageBox.x + pageBox.width / 2,
        pageBox.y + pageBox.height * 0.6,
      );
      await expect(undo).toBeEnabled({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  });
});
