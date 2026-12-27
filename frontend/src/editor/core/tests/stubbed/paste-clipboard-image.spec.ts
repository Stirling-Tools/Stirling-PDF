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
// Pages 2-4 carry their own /Rotate of 90, 270 and 180 degrees.
const ROTATED_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/rotated-pages.pdf",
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

/**
 * Whether the screenshot of `region` matches the sample image upright more
 * closely than turned half way, which keeps its landscape shape.
 */
async function showsSampleUpright(
  page: Page,
  region: { x: number; y: number; width: number; height: number },
): Promise<boolean> {
  const shot = (await page.screenshot({ clip: region })).toString("base64");
  return page.evaluate(
    async ([shotB64, sampleB64]) => {
      const load = (b64: string) =>
        createImageBitmap(
          new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]),
        );
      const [shown, sample] = await Promise.all([
        load(shotB64),
        load(sampleB64),
      ]);
      const w = 64;
      const h = 32;
      const pixels = (image: ImageBitmap, halfTurn: boolean) => {
        const ctx = new OffscreenCanvas(w, h).getContext("2d")!;
        if (halfTurn) {
          ctx.translate(w, h);
          ctx.rotate(Math.PI);
        }
        ctx.drawImage(image, 0, 0, w, h);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const target = pixels(shown, false);
      const distance = (other: Uint8ClampedArray) =>
        target.reduce((sum, v, i) => sum + Math.abs(v - other[i]), 0);
      return distance(pixels(sample, false)) < distance(pixels(sample, true));
    },
    [shot, PNG_BASE64],
  );
}

async function imageState(page: Page): Promise<ImageState> {
  return page.evaluate(() => {
    const s = (window as unknown as EditorTestWindow).__editor_store;
    // Pastes land on the page in view, the first; counting only it keeps
    // later pages that load in the meantime out of the total.
    const count = s.doc.page(0).images.length;
    const ids = s.selection.value.imageIds;
    return { count, selectedId: ids.length === 1 ? ids[0] : null };
  });
}

/**
 * Pastes through the right-click menu at `at`, on an empty part of the page,
 * and waits until the image it places there is the one selected.
 */
async function pasteFromMenuAt(
  page: Page,
  at: { x: number; y: number },
): Promise<void> {
  await page.mouse.click(at.x, at.y, { button: "right" });
  await page.getByTestId("pdf-editor-context-paste").click();
  await expect
    .poll(async () => {
      const { selectedId } = await imageState(page);
      if (!selectedId) return false;
      const box = await page
        .getByTestId(`pdf-editor-image-${selectedId}`)
        .boundingBox();
      return (
        !!box &&
        Math.abs(box.x + box.width / 2 - at.x) < 5 &&
        Math.abs(box.y + box.height / 2 - at.y) < 5
      );
    })
    .toBe(true);
}

async function openEditor(page: Page): Promise<number> {
  await openInTextEditor(page, SAMPLE);
  await expect(page.getByTestId("pdf-editor-page-0")).toBeVisible({
    timeout: 60_000,
  });
  return (await imageState(page)).count;
}

test.describe("text editor: paste an image from the clipboard", () => {
  test("Ctrl+V puts the image on the page, selected, to move and resize", async ({
    page,
  }) => {
    const before = await openEditor(page);
    await copyImageToClipboard(page);
    await page.keyboard.press("ControlOrMeta+V");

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
    await page.keyboard.press("ControlOrMeta+V");
    // An image is decoded before it is added, so a second paste that is seen
    // to land shows any image the first one took would have landed too.
    const pageBox = (await page
      .getByTestId("pdf-editor-page-0")
      .boundingBox())!;
    await pasteFromMenuAt(page, { x: pageBox.x + 250, y: pageBox.y + 250 });
    expect((await imageState(page)).count).toBe(before + 1);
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
    await pasteFromMenuAt(page, { x: pageBox.x + 250, y: pageBox.y + 250 });
    expect((await imageState(page)).count).toBe(before + 1);
  });
});

test.describe("Add Image tool: paste an image from the clipboard", () => {
  async function openAddImage(page: Page, pdf = SAMPLE_PDF) {
    await page.goto("/add-image");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, pdf);
    await expect(page.getByText("Upload an image")).toBeVisible();
    const pdfPage = page.locator('[data-page-index="0"]').first();
    await expect(pdfPage).toBeVisible();
    return pdfPage;
  }

  test("Ctrl+V after clicking the page puts the image where you clicked", async ({
    page,
  }) => {
    const pdfPage = await openAddImage(page);
    const undo = page.getByRole("button", { name: "Undo" });
    await expect(undo).toBeDisabled();
    await copyImageToClipboard(page);
    const box = (await pdfPage.boundingBox())!;
    const at = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.6 };
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press("ControlOrMeta+V");

    await expect(undo).toBeEnabled();
    // Left paused, so the next click moves the image rather than stamping a copy.
    await expect(
      page.getByRole("button", { name: "Resume placement" }),
    ).toBeVisible();
    // The placed stamp is the page's one image narrower than the page render.
    await expect
      .poll(() =>
        pdfPage
          .locator("img")
          .evaluateAll((images: HTMLImageElement[], pageWidth: number) => {
            const r = images
              .map((image) => image.getBoundingClientRect())
              .find((b) => b.width > 0 && b.width < pageWidth - 1);
            return r
              ? [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]
              : null;
          }, box.width),
      )
      .toEqual([Math.round(at.x), Math.round(at.y)]);
  });

  test("Ctrl+V after clicking elsewhere loads the image to click and place", async ({
    page,
  }) => {
    const pdfPage = await openAddImage(page);
    const undo = page.getByRole("button", { name: "Undo" });
    await copyImageToClipboard(page);
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+V");

    await expect(page.getByAltText("Current image signature")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Pause placement" }),
    ).toBeVisible();
    await expect(undo).toBeDisabled();
    // The stamp tool loads the image a moment after placement arms.
    const box = (await pdfPage.boundingBox())!;
    await expect(async () => {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
      await expect(undo).toBeEnabled({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  });

  test("Ctrl+V on a rotated page lands on the click, upright", async ({
    page,
  }) => {
    await openAddImage(page, ROTATED_PDF);
    await copyImageToClipboard(page);
    for (const pageIndex of [1, 2, 3]) {
      const pdfPage = page.locator(`[data-page-index="${pageIndex}"]`).first();
      await pdfPage.scrollIntoViewIfNeeded();
      const box = (await pdfPage.boundingBox())!;
      // Low on the page: the last image's floating menu can overhang its top.
      const at = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.6 };
      await page.mouse.click(at.x, at.y);
      await page.keyboard.press("ControlOrMeta+V");
      const imageBox = () =>
        pdfPage
          .locator("img")
          .evaluateAll((images: HTMLImageElement[], pageWidth: number) => {
            const r = images
              .map((image) => image.getBoundingClientRect())
              .find((b) => b.width > 0 && b.width < pageWidth - 1);
            return r && { x: r.x, y: r.y, width: r.width, height: r.height };
          }, box.width);
      await expect
        .poll(async () => {
          const r = await imageBox();
          return (
            r && [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]
          );
        })
        .toEqual([Math.round(at.x), Math.round(at.y)]);
      // The sample is landscape, so a quarter turn too few or many shows tall.
      const r = (await imageBox())!;
      expect(r.width).toBeGreaterThan(r.height);
      expect(await showsSampleUpright(page, r)).toBe(true);
      await expect(
        page.getByRole("button", { name: "Resume placement" }),
      ).toBeVisible();
    }
  });
});
