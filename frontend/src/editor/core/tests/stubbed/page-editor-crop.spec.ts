import path from "node:path";

import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  uploadFiles,
  dismissTourTooltip,
  switchView,
} from "@editor/tests/helpers/ui-helpers";

/**
 * Cropping in the Page Editor: dragging a tile's crop corner, cropping a
 * selection, removing a crop, and that a save writes the crop into the file.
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
});
