import path from "node:path";

import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  uploadFiles,
  dismissTourTooltip,
  switchView,
} from "@editor/tests/helpers/ui-helpers";

/**
 * Cropping in the Page Editor: dragging a tile's crop corner, cropping a
 * selection, cropping in the page view, removing a crop, Auto crop from the
 * bar, and that a save writes the crop into the file. Also the Crop tool's Auto
 * crop all pages, which shares the bar's settings panel.
 */

const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);
const ROTATED_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/rotated-pages.pdf",
);

test.use({ autoGoto: false, viewport: { width: 1600, height: 900 } });

type Page = import("@playwright/test").Page;
type Locator = import("@playwright/test").Locator;

function track(page: Page) {
  return page.locator(`section[aria-label="sample.pdf"]`);
}

function tile(page: Page, index: number) {
  return track(page).locator("[data-page-id]").nth(index);
}

async function openPageEditor(page: Page) {
  await page.goto("/editor", {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await uploadFiles(page, [SAMPLE_PDF]);
  await dismissTourTooltip(page);
  await switchView(page, "Page Editor");
  await expect(page.getByTestId("page-tracks")).toBeVisible({
    timeout: 30_000,
  });
  await expect(tile(page, 0).locator("img")).toBeVisible({ timeout: 60_000 });
}

/** Height over width of a tile's thumbnail, as rendered from the file. */
async function thumbnailAspect(page: Page, index: number): Promise<number> {
  const img = tile(page, index).locator("img");
  await expect
    .poll(() => img.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(0);
  return img.evaluate(
    (node: HTMLImageElement) => node.naturalHeight / node.naturalWidth,
  );
}

/** Drags the top-left corner in by these shares of the page's width and height. */
async function dragTopLeftCorner(
  page: Page,
  index: number,
  across = 0.4,
  down = 0.1,
) {
  const first = tile(page, index);
  await first.hover();
  await dragTopLeftHandle(page, first, across, down);
}

/** The same drag on whatever shows a page's crop handles. */
async function dragTopLeftHandle(
  page: Page,
  shown: Locator,
  across: number,
  down: number,
) {
  const handle = shown.locator('[data-corner="nw"]');
  const imageBox = await shown.locator("img").boundingBox();
  const handleBox = await handle.boundingBox();
  if (!imageBox || !handleBox) throw new Error("tile not laid out");
  const startX = handleBox.x + handleBox.width / 2;
  const startY = handleBox.y + handleBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(
    startX + imageBox.width * across,
    startY + imageBox.height * down,
    { steps: 8 },
  );
  await page.mouse.up();
}

/** The crop frame lies exactly over the page, and all of it is on screen. */
async function expectFrameOnPage(view: Locator) {
  const frame = view.locator("[data-crop-frame]");
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => {
      const image = await view.locator("img").boundingBox();
      const box = await frame.boundingBox();
      if (!image || !box) return Infinity;
      return Math.max(
        Math.abs(image.x - box.x),
        Math.abs(image.y - box.y),
        Math.abs(image.width - box.width),
        Math.abs(image.height - box.height),
      );
    })
    .toBeLessThan(2);
  for (const corner of await view.locator("[data-corner]").all()) {
    await expect(corner).toBeInViewport({ ratio: 1 });
  }
}

test.describe("Page editor crop", () => {
  test("dragging a corner crops the page, and a save writes the crop into the file", async ({
    page,
  }) => {
    await openPageEditor(page);
    const before = await thumbnailAspect(page, 0);

    await dragTopLeftCorner(page, 0, 0.5, 0.1);
    await expect(tile(page, 0).locator("[data-cropped]")).toHaveCount(1);
    await expect(track(page)).toContainText("edited");
    // A corner drag edits the crop; it neither selects nor moves the page.
    await expect(tile(page, 0)).toHaveAttribute("data-selected", "false");

    await page
      .getByRole("button", { name: "Save changes to all files" })
      .click();
    await expect(track(page)).toContainText("v2", { timeout: 90_000 });
    await expect(track(page)).not.toContainText("edited");

    // The rebuilt tile renders the saved page, now its kept part only.
    await expect(tile(page, 0).locator("[data-cropped]")).toHaveCount(0);
    await expect
      .poll(() => thumbnailAspect(page, 0), { timeout: 30_000 })
      .not.toBeCloseTo(before, 1);
  });

  test("cropping a selected page crops the whole selection, live", async ({
    page,
  }) => {
    await page.goto("/editor", {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await uploadFiles(page, [ROTATED_PDF]);
    await dismissTourTooltip(page);
    await switchView(page, "Page Editor");
    const rotated = page.locator(`section[aria-label="rotated-pages.pdf"]`);
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });
    for (let i = 0; i < 4; i++) {
      await expect(tiles.nth(i).locator("img")).toBeVisible({
        timeout: 60_000,
      });
    }
    const cropped = rotated.locator("[data-cropped]");

    await tiles.nth(0).click();
    await tiles.nth(2).click({ modifiers: ["Shift"] });
    await expect(
      rotated.locator('[data-page-id][data-selected="true"]'),
    ).toHaveCount(3);

    // Mid-drag, the other selected pages already show the crop.
    const dragged = tiles.nth(1);
    await dragged.hover();
    const handle = await dragged.locator('[data-corner="se"]').boundingBox();
    if (!handle) throw new Error("handle not laid out");
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 30, y - 40, { steps: 6 });
    await expect(tiles.nth(0).locator("[data-previewing]")).toHaveCount(1);
    await expect(tiles.nth(3).locator("[data-previewing]")).toHaveCount(0);
    await page.mouse.up();

    await expect(cropped).toHaveCount(3);
    await expect(tiles.nth(3).locator("[data-cropped]")).toHaveCount(0);

    // One undo step takes the crop off every page it went on.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(cropped).toHaveCount(0);
    await page.getByRole("button", { name: "Redo" }).click();
    await expect(cropped).toHaveCount(3);

    // Remove crop on a selected page clears the whole selection's.
    await tiles.nth(0).hover();
    await tiles.nth(0).getByRole("button", { name: "Remove crop" }).click();
    await expect(cropped).toHaveCount(0);
  });

  test("a page can be cropped in the page view, and the list keeps the crop", async ({
    page,
  }) => {
    await openPageEditor(page);
    await tile(page, 0).hover();
    await tile(page, 0).getByRole("button", { name: "View page" }).click();
    const view = page.getByRole("dialog");
    await expectFrameOnPage(view);

    await dragTopLeftHandle(page, view, 0.3, 0.2);
    await expect(view.locator("[data-cropped]")).toHaveCount(1);
    await expectFrameOnPage(view);

    // Dragged back out and let go past the dialog: the crop goes, the view stays.
    const handle = await view.locator('[data-corner="nw"]').boundingBox();
    if (!handle) throw new Error("handle not laid out");
    await page.mouse.move(
      handle.x + handle.width / 2,
      handle.y + handle.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(5, 5, { steps: 8 });
    await page.mouse.up();
    await expect(view.locator("[data-cropped]")).toHaveCount(0);
    await expect(view).toBeVisible();
    await dragTopLeftHandle(page, view, 0.3, 0.2);
    await expect(view.locator("[data-cropped]")).toHaveCount(1);

    await page.keyboard.press("Escape");
    await expect(view).toBeHidden();
    await expect(tile(page, 0).locator("[data-cropped]")).toHaveCount(1);
    await expect(tile(page, 0)).toHaveAttribute("data-selected", "false");

    // The view opens on the crop the list has.
    await tile(page, 0).hover();
    await tile(page, 0).getByRole("button", { name: "View page" }).click();
    await expect(view.locator("[data-cropped]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(view).toBeHidden();

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(tile(page, 0).locator("[data-cropped]")).toHaveCount(0);
  });

  test("the page view crops only the page it shows, turned or not", async ({
    page,
  }) => {
    await page.goto("/editor", {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await uploadFiles(page, [ROTATED_PDF]);
    await dismissTourTooltip(page);
    await switchView(page, "Page Editor");
    const rotated = page.locator(`section[aria-label="rotated-pages.pdf"]`);
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });
    await expect(tiles.nth(0).locator("img")).toBeVisible({ timeout: 60_000 });
    await tiles.nth(0).click();
    await tiles.nth(3).click({ modifiers: ["Shift"] });
    await expect(
      rotated.locator('[data-page-id][data-selected="true"]'),
    ).toHaveCount(4);

    await tiles.nth(0).hover();
    await tiles.nth(0).getByRole("button", { name: "View page" }).click();
    const view = page.getByRole("dialog");
    for (let i = 0; i < 4; i++) {
      await expect(view).toContainText(`Page ${i + 1} of 4`);
      await expectFrameOnPage(view);
      if (i < 3) await page.keyboard.press("ArrowRight");
    }

    const handle = await view.locator('[data-corner="se"]').boundingBox();
    if (!handle) throw new Error("handle not laid out");
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    const image = await view.locator("img").boundingBox();
    if (!image) throw new Error("page not laid out");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(
      (x + image.x + image.width / 2) / 2,
      (y + image.y + image.height / 2) / 2,
      { steps: 6 },
    );
    await page.mouse.up();
    await expect(view.locator("[data-cropped]")).toHaveCount(1);

    await page.keyboard.press("Escape");
    await expect(view).toBeHidden();
    await expect(tiles.nth(3).locator("[data-cropped]")).toHaveCount(1);
    await expect(rotated.locator("[data-cropped]")).toHaveCount(1);
  });

  test("Remove crop and Undo take a crop back off", async ({ page }) => {
    await openPageEditor(page);
    await dragTopLeftCorner(page, 0);
    await expect(tile(page, 0).locator("[data-cropped]")).toHaveCount(1);

    await tile(page, 0).hover();
    await tile(page, 0).getByRole("button", { name: "Remove crop" }).click();
    await expect(tile(page, 0).locator("[data-cropped]")).toHaveCount(0);
    await expect(track(page)).not.toContainText("edited");

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(tile(page, 0).locator("[data-cropped]")).toHaveCount(1);
  });

  test("Auto crop runs from its hover menu and crops every page in one undoable step", async ({
    page,
  }) => {
    await openPageEditor(page);
    const tiles = track(page).locator("[data-page-id]");
    const count = await tiles.count();

    // Hovering opens the settings menu; nothing runs until Run.
    await page.getByRole("button", { name: "Auto crop" }).hover();
    const run = page.getByRole("button", { name: "Run", exact: true });
    await expect(run).toBeVisible();
    await page.getByText("Large", { exact: true }).click();
    await expect(track(page).locator("[data-cropped]")).toHaveCount(0);
    await run.click();
    await expect(track(page).locator("[data-cropped]")).toHaveCount(count, {
      timeout: 60_000,
    });
    await expect(track(page)).toContainText("edited");

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(track(page).locator("[data-cropped]")).toHaveCount(0);
  });

  test("the Crop tool's Auto crop all pages runs from its popover as a new version", async ({
    page,
  }) => {
    await page.goto("/crop", {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await uploadFiles(page, [SAMPLE_PDF]);
    await dismissTourTooltip(page);
    await switchView(page, "Page Editor");
    await expect(tile(page, 0).locator("img")).toBeVisible({ timeout: 60_000 });
    const before = await thumbnailAspect(page, 0);

    await page.getByRole("button", { name: "Auto crop all pages" }).click();
    const run = page.getByRole("button", { name: "Run", exact: true });
    await expect(run).toBeVisible();
    await page.getByText("Large", { exact: true }).click();
    await run.click();

    await expect(run).toBeHidden();
    await expect(track(page)).toContainText("v2", { timeout: 90_000 });
    await expect(
      page.getByRole("button", { name: "Undo" }).last(),
    ).toBeVisible();
    await expect
      .poll(() => thumbnailAspect(page, 0), { timeout: 30_000 })
      .not.toBeCloseTo(before, 2);
  });

  test("the Crop tool's Auto crop leaves cropped pages alone unless told to overwrite them", async ({
    page,
  }) => {
    await page.goto("/crop", {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await uploadFiles(page, [SAMPLE_PDF]);
    await dismissTourTooltip(page);
    await switchView(page, "Page Editor");
    await expect(tile(page, 0).locator("img")).toBeVisible({ timeout: 60_000 });

    const autoCrop = page.getByRole("button", { name: "Auto crop all pages" });
    const run = page.getByRole("button", { name: "Run", exact: true });
    // The review's Download appears with the run's last result, so it marks
    // the run as finished; the review itself shows before that, and leaving
    // it early lets the late download bring it back over the settings.
    const review = page.getByRole("button", { name: "Download", exact: true });
    const runAutoCrop = async (margin: string, overwrite: boolean) => {
      await expect(autoCrop).toBeEnabled();
      await autoCrop.click();
      await expect(run).toBeVisible();
      await page.getByText(margin, { exact: true }).click();
      const box = page.getByRole("checkbox", {
        name: "Overwrite existing crops",
      });
      if ((await box.isChecked()) !== overwrite) {
        await page.getByText("Overwrite existing crops").click();
      }
      await expect(box).toBeChecked({ checked: overwrite });
      await run.click();
      await expect(run).toBeHidden();
      await expect(review).toBeVisible({ timeout: 90_000 });
    };
    const backToSettings = async () => {
      await page.getByText("Select Crop Area").click();
      await expect(review).toBeHidden();
      await expect(autoCrop).toBeVisible();
    };

    await runAutoCrop("Large", false);
    await expect(track(page)).toContainText("v2", { timeout: 90_000 });
    const large = await thumbnailAspect(page, 0);

    await backToSettings();
    await runAutoCrop("Small", false);
    expect(await thumbnailAspect(page, 0)).toBeCloseTo(large, 2);

    await backToSettings();
    await runAutoCrop("Small", true);
    await expect
      .poll(() => thumbnailAspect(page, 0), { timeout: 90_000 })
      .not.toBeCloseTo(large, 2);
  });
});
