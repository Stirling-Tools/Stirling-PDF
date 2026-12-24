import path from "node:path";

import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  uploadFiles,
  dismissTourTooltip,
  switchView,
} from "@editor/tests/helpers/ui-helpers";

/**
 * Cropping in the Page Editor: dragging a tile's crop corner, removing a crop,
 * Auto crop from the bar, and that a save writes the crop into the file. Also
 * the Crop tool's Auto crop all pages, which shares the bar's settings panel.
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
  const handle = first.locator('[data-corner="nw"]');
  const imageBox = await first.locator("img").boundingBox();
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
