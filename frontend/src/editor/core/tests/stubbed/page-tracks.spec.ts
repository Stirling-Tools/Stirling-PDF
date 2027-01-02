import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";

import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  uploadFiles,
  dismissTourTooltip,
  switchView,
} from "@editor/tests/helpers/ui-helpers";

// 4 portrait pages whose intrinsic /Rotate is 0, 90, 270, 180.
const ROTATED_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/rotated-pages.pdf",
);
const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);

test.use({ autoGoto: false });

/** The lane of one track, addressed by the file it saves back to. */
function track(page: import("@playwright/test").Page, name: string) {
  return page.locator(`section[aria-label="${name}"]`);
}

/**
 * Rotations as the editor is displaying them. Thumbnails load lazily, so this
 * waits for the images before reading: an empty list means "not loaded yet",
 * not "no rotation".
 */
async function readRotations(
  lane: import("@playwright/test").Locator,
  expectedCount: number,
) {
  const imgs = lane.locator("[data-page-id] img[data-original-rotation]");
  await expect(imgs).toHaveCount(expectedCount, { timeout: 60_000 });
  return imgs.evaluateAll((nodes) =>
    nodes.map((node) => Number(node.getAttribute("data-original-rotation"))),
  );
}

/**
 * Presses on one tile and drags to a fraction across another, without
 * releasing. dnd-kit's PointerSensor needs a real pointer sequence past its
 * activation distance, and the intermediate moves let it measure the target.
 */
async function dragPageOver(
  page: import("@playwright/test").Page,
  from: import("@playwright/test").Locator,
  to: import("@playwright/test").Locator,
  fractionAcross = 0.25,
) {
  const source = await from.boundingBox();
  const target = await to.boundingBox();
  if (!source || !target) throw new Error("drag endpoints are not laid out");

  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  const dropX = target.x + target.width * fractionAcross;
  const dropY = target.y + target.height / 2;
  for (const step of [0.2, 0.5, 0.8, 1]) {
    await page.mouse.move(
      source.x + (dropX - source.x) * step,
      source.y + (dropY - source.y) * step,
      { steps: 8 },
    );
  }
}

/**
 * The file the viewer is showing, per the sidebar's "viewed" row marker. Note
 * `.selected` is workbench selection, which is a different thing.
 */
function viewerActiveFile(page: import("@playwright/test").Page) {
  return page.locator(".file-sidebar-file-item.viewed .file-sidebar-file-name");
}

/** The tile the insertion line is currently drawn against. */
function dropTarget(page: import("@playwright/test").Page) {
  return page.locator("[data-page-id][data-drop-before]");
}

/**
 * Releases once the insertion line shows the drop landing beside `to`: the drop
 * resolves against dnd-kit's hovered target, which can trail the last pointer
 * move, so releasing at once can land a slot short. Past the midpoint, `to` must
 * be the last page of its track.
 */
async function dragPageOnto(
  page: import("@playwright/test").Page,
  from: import("@playwright/test").Locator,
  to: import("@playwright/test").Locator,
  fractionAcross = 0.25,
) {
  await dragPageOver(page, from, to, fractionAcross);
  await expect(to).toHaveAttribute(
    fractionAcross < 0.5 ? "data-drop-before" : "data-drop-after-last",
    "true",
  );
  await page.mouse.up();
}

/** Drops `from` into the empty gap between two adjacent tiles, over neither. */
async function dragPageIntoGap(
  page: import("@playwright/test").Page,
  from: import("@playwright/test").Locator,
  leftTile: import("@playwright/test").Locator,
  rightTile: import("@playwright/test").Locator,
) {
  const source = await from.boundingBox();
  const left = await leftTile.boundingBox();
  const right = await rightTile.boundingBox();
  if (!source || !left || !right)
    throw new Error("drag endpoints are not laid out");
  const gapX = (left.x + left.width + right.x) / 2;
  const gapY = left.y + left.height / 2;
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  for (const step of [0.2, 0.5, 0.8, 1]) {
    await page.mouse.move(
      source.x + (gapX - source.x) * step,
      source.y + (gapY - source.y) * step,
      { steps: 8 },
    );
  }
  await expect(rightTile).toHaveAttribute("data-drop-before", "true");
  await page.mouse.up();
}

/** The order of the tracks, top to bottom. */
async function trackOrder(page: import("@playwright/test").Page) {
  return page
    .locator("section[aria-label] header")
    .evaluateAll((headers) =>
      headers.map(
        (h) =>
          (h.closest("section") as HTMLElement).getAttribute("aria-label") ??
          "",
      ),
    );
}

/** Drags a track's header onto another track, vertically. */
async function dragTrackOnto(
  page: import("@playwright/test").Page,
  sourceName: string,
  targetName: string,
  fractionDown = 0.25,
) {
  const from = await page
    .locator(`section[aria-label="${sourceName}"] header`)
    .boundingBox();
  const target = await page
    .locator(`section[aria-label="${targetName}"]`)
    .boundingBox();
  if (!from || !target) throw new Error("tracks are not laid out");

  await page.mouse.move(from.x + 140, from.y + from.height / 2);
  await page.mouse.down();
  const toX = target.x + 140;
  const toY = target.y + target.height * fractionDown;
  for (const step of [0.3, 0.7, 1]) {
    await page.mouse.move(
      from.x + 140 + (toX - (from.x + 140)) * step,
      from.y + from.height / 2 + (toY - (from.y + from.height / 2)) * step,
      { steps: 8 },
    );
  }
  await page.mouse.up();
}

function viewOption(page: import("@playwright/test").Page, label: string) {
  return page
    .locator('[data-tour="view-switcher"]')
    .first()
    .getByRole("radio", { name: label });
}

/**
 * Pinches in, at the pointer, until one page fills `lane`. A trackpad pinch
 * arrives as ctrl + wheel, and there is a pause after each column, so it keeps
 * pinching until the page is there.
 */
async function pinchToOnePagePerRow(
  page: import("@playwright/test").Page,
  lane: import("@playwright/test").Locator,
) {
  await page.keyboard.down("Control");
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, -25);
        const tile = await lane.locator("[data-page-id]").first().boundingBox();
        const laneBox = await lane.boundingBox();
        return tile && laneBox ? tile.width / laneBox.width : 0;
      },
      { timeout: 30_000, intervals: [20] },
    )
    .toBeGreaterThan(0.85);
  await page.keyboard.up("Control");
}

async function openPageEditor(page: import("@playwright/test").Page) {
  await page.goto("/editor", {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await uploadFiles(page, [ROTATED_PDF, SAMPLE_PDF]);
  await dismissTourTooltip(page);
  await switchView(page, "Page Editor");
  await expect(page.getByTestId("page-tracks")).toBeVisible({
    timeout: 30_000,
  });
  // Each file's pages load separately, and select-all or typed page numbers
  // reach only the pages already there.
  await expect(
    track(page, "rotated-pages.pdf").locator("[data-page-id]"),
  ).toHaveCount(4, { timeout: 30_000 });
  await expect(track(page, "sample.pdf").locator("[data-page-id]")).toHaveCount(
    1,
    { timeout: 30_000 },
  );
}

test.describe("Page Editor tracks", () => {
  test("expands every open PDF into its own track of pages", async ({
    page,
  }) => {
    await openPageEditor(page);

    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    await expect(rotated).toBeVisible({ timeout: 30_000 });
    await expect(sample).toBeVisible();

    // Each track holds only its own file's pages.
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    await expect(sample.locator("[data-page-id]")).toHaveCount(1);

    // Pages start at their true source rotation, not upright.
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);
  });

  test("rotating and deleting are held in memory until save, then versioned", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });

    // Rotate page 3 right: 270 + 90 lands on 0, the case a save must not drop.
    const third = rotated.locator("[data-page-id]").nth(2);
    await third.hover();
    await third.getByRole("button", { name: "Rotate right" }).click();
    await expect(third.locator("img[data-original-rotation]")).toHaveAttribute(
      "data-original-rotation",
      "0",
    );

    // Delete the last page. Nothing is written yet, so the track just shrinks.
    const fourth = rotated.locator("[data-page-id]").nth(3);
    await fourth.hover();
    await fourth.getByRole("button", { name: "Delete page" }).click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(3);
    await expect(rotated).toContainText("edited");

    // Undo restores it; redo takes it away again.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4);
    await page.getByRole("button", { name: "Redo" }).click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(3);

    await page
      .getByRole("button", { name: "Save changes to all files" })
      .click();

    // The save landed as version 2 of the same file, with nothing pending.
    const saved = track(page, "rotated-pages.pdf");
    await expect(saved).toContainText("v2", { timeout: 90_000 });
    await expect(saved).not.toContainText("edited");
    await expect(saved.locator("[data-page-id]")).toHaveCount(3);

    // The rebuilt track reads its rotations back out of the saved PDF, so this
    // proves the bytes carry the absolute rotation the editor was showing,
    // including page 3's 270 + 90 = 0, which a relative write would drop.
    expect(await readRotations(saved, 3)).toEqual([0, 90, 0]);

    // The other file was untouched, so it must still be at version 1.
    await expect(track(page, "sample.pdf")).not.toContainText("v2");
  });

  test("dragging pages between tracks moves them, and an emptied track closes on save", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    await expect(sample.locator("[data-page-id]")).toHaveCount(1);

    // Move sample.pdf's only page in front of rotated-pages.pdf's first page.
    await dragPageOnto(
      page,
      sample.locator("[data-page-id]").first(),
      rotated.locator("[data-page-id]").first(),
    );

    await expect(rotated.locator("[data-page-id]")).toHaveCount(5);
    await expect(sample.locator("[data-page-id]")).toHaveCount(0);
    // Both tracks are dirty: one gained a page, the other lost its last one.
    await expect(rotated).toContainText("edited");
    await expect(sample).toContainText("edited");

    await page
      .getByRole("button", { name: "Save changes to all files" })
      .click();

    // The emptied file leaves the workbench; the other keeps the moved page.
    await expect(track(page, "sample.pdf")).toHaveCount(0, { timeout: 90_000 });
    const saved = track(page, "rotated-pages.pdf");
    await expect(saved).toContainText("v2");
    await expect(saved.locator("[data-page-id]")).toHaveCount(5);
    // The dragged page landed first, ahead of the original page 1.
    expect(await readRotations(saved, 5)).toEqual([0, 0, 90, 270, 180]);
  });

  test("dragging within a track reorders only that track", async ({ page }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    // Move the last page (180) to the front.
    await dragPageOnto(
      page,
      rotated.locator("[data-page-id]").nth(3),
      rotated.locator("[data-page-id]").first(),
    );

    await expect(rotated.locator("[data-page-id]")).toHaveCount(4);
    expect(await readRotations(rotated, 4)).toEqual([180, 0, 90, 270]);
    await expect(track(page, "sample.pdf")).not.toContainText("edited");
  });

  test("a page dropped in the gap between pages lands between them", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    // Drop the last page into the gap between the first two, over neither tile.
    const tiles = rotated.locator("[data-page-id]");
    await dragPageIntoGap(page, tiles.nth(3), tiles.nth(0), tiles.nth(1));

    await expect(rotated.locator("[data-page-id]")).toHaveCount(4);
    expect(await readRotations(rotated, 4)).toEqual([0, 180, 90, 270]);
  });

  test("prompts when leaving with pending edits, and can save from the prompt", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });

    const last = rotated.locator("[data-page-id]").nth(3);
    await last.hover();
    await last.getByRole("button", { name: "Delete page" }).click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(3);

    await switchView(page, "Active Files");

    await expect(
      page.getByRole("heading", { name: "Unsaved Changes" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Save & Leave" }).click();
    // The prompt closes a render before the leave lands, and a click on the
    // still-selected Page Editor in that gap changes nothing.
    await expect(viewOption(page, "Active Files")).toBeChecked({
      timeout: 90_000,
    });

    // Back in the editor, the delete is now version 2 rather than pending.
    await switchView(page, "Page Editor");
    const saved = track(page, "rotated-pages.pdf");
    await expect(saved).toContainText("v2", { timeout: 90_000 });
    await expect(saved.locator("[data-page-id]")).toHaveCount(3);
    await expect(saved).not.toContainText("edited");
  });

  test("download writes out the pending edits without saving them", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    // One file only: WebKit surfaces just the first of several back-to-back downloads.
    const sample = track(page, "sample.pdf");
    await sample
      .locator("header")
      .getByRole("button", { name: "Close file" })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close File" })
      .click();
    await expect(sample).toHaveCount(0);

    const last = rotated.locator("[data-page-id]").nth(3);
    await last.hover();
    await last.getByRole("button", { name: "Delete page" }).click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(3);

    const download = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Download Files" }).click();
    const edited = await download;
    expect(edited.suggestedFilename()).toBe("rotated-pages.pdf");
    const target = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "page-tracks-")),
      "rotated-pages.pdf",
    );
    await edited.saveAs(target);
    const pdf = await PDFDocument.load(fs.readFileSync(target));
    expect(pdf.getPageCount()).toBe(3);

    // Downloading is not saving: the edit is still pending on version 1.
    await expect(rotated).toContainText("edited");
    await expect(rotated).not.toContainText("v2");
  });

  test("close asks first, and offers save or discard when edits are pending", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    const closeAll = page
      .locator(".workbench-bar")
      .getByRole("button", { name: "Close All Files" });
    const dialog = page.getByRole("dialog");

    await closeAll.click();
    await expect(dialog).toContainText(
      "Are you sure you want to close all files?",
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    const last = rotated.locator("[data-page-id]").nth(3);
    await last.hover();
    await last.getByRole("button", { name: "Delete page" }).click();
    await closeAll.click();
    await expect(dialog).toContainText("This file has unsaved changes.");
    await expect(dialog).toContainText("rotated-pages.pdf");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(3);
    await expect(rotated).toContainText("edited");

    await closeAll.click();
    await dialog
      .getByRole("button", { name: "Discard changes and close" })
      .click();
    await expect(rotated).toHaveCount(0, { timeout: 30_000 });
    await expect(track(page, "sample.pdf")).toHaveCount(0);
  });

  test("selecting a track from its header lets the bar act on just its pages", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });

    const header = rotated.locator("header");
    await header
      .getByRole("button", { name: "Select All", exact: true })
      .click();
    // Like the bar's, the track's toggle names what the next click does.
    await expect(
      header.getByRole("button", { name: "Deselect All", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Delete selected pages" }).click();

    await expect(rotated.locator("[data-page-id]")).toHaveCount(0);
    // The other track was never selected, so it is untouched.
    await expect(
      track(page, "sample.pdf").locator("[data-page-id]"),
    ).toHaveCount(1);
  });

  test("a track's close button confirms, and offers save when that file has edits", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    const closeOf = (lane: import("@playwright/test").Locator) =>
      lane.locator("header").getByRole("button", { name: "Close file" });
    const dialog = page.getByRole("dialog");

    const last = rotated.locator("[data-page-id]").nth(3);
    await last.hover();
    await last.getByRole("button", { name: "Delete page" }).click();

    await closeOf(sample).click();
    await expect(dialog).toContainText(
      "Are you sure you want to close this file?",
    );
    await dialog.getByRole("button", { name: "Close File" }).click();
    await expect(sample).toHaveCount(0);
    // Closing an unrelated file leaves the other track's pending edit alone.
    await expect(rotated.locator("[data-page-id]")).toHaveCount(3);
    await expect(rotated).toContainText("edited");

    await closeOf(rotated).click();
    await expect(dialog).toContainText("This file has unsaved changes.");
    await dialog.getByRole("button", { name: "Save and close" }).click();
    await expect(rotated).toHaveCount(0, { timeout: 90_000 });
    await expect(page.locator("[data-track-file-id]")).toHaveCount(0);
  });

  test("a page's move buttons shift it one place within its track", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const first = rotated.locator("[data-page-id]").first();
    await first.hover();
    // Only the directions a page can actually move are offered.
    await expect(first.getByRole("button", { name: "Move left" })).toHaveCount(
      0,
    );
    await first.getByRole("button", { name: "Move right" }).click();
    expect(await readRotations(rotated, 4)).toEqual([90, 0, 270, 180]);
    await expect(rotated).toContainText("edited");

    const last = rotated.locator("[data-page-id]").last();
    await last.hover();
    await expect(last.getByRole("button", { name: "Move right" })).toHaveCount(
      0,
    );
    await last.getByRole("button", { name: "Move left" }).click();
    expect(await readRotations(rotated, 4)).toEqual([90, 0, 180, 270]);
  });

  test("page numbers typed in the bar select that page of every track", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    const selectedIn = (lane: import("@playwright/test").Locator) =>
      lane.locator('[data-page-id][data-selected="true"]');

    await page
      .locator(".workbench-bar")
      .getByRole("button", { name: "Select by Page Numbers" })
      .click();
    await page.getByPlaceholder("1,3,5-10").fill("1,3");

    await expect(selectedIn(rotated)).toHaveCount(2);
    await expect(rotated.locator("[data-page-id]").nth(0)).toHaveAttribute(
      "data-selected",
      "true",
    );
    await expect(rotated.locator("[data-page-id]").nth(2)).toHaveAttribute(
      "data-selected",
      "true",
    );
    // sample.pdf has no page 3, so only its first page matches.
    await expect(selectedIn(sample)).toHaveCount(1);
  });

  test("page numbers typed on a track select only within that track", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    const selectedIn = (lane: import("@playwright/test").Locator) =>
      lane.locator('[data-page-id][data-selected="true"]');

    await sample.locator("[data-page-id]").first().click();
    await expect(selectedIn(sample)).toHaveCount(1);

    await rotated
      .locator("header")
      .getByRole("button", { name: "Select by Page Numbers" })
      .click();
    await page.getByPlaceholder("1,3,5-10").fill("2-3");

    await expect(selectedIn(rotated)).toHaveCount(2);
    await expect(rotated.locator("[data-page-id]").nth(1)).toHaveAttribute(
      "data-selected",
      "true",
    );
    // Another track's selection is left as it was.
    await expect(selectedIn(sample)).toHaveCount(1);

    // Narrowing the typed range replaces this track's selection.
    await page.getByPlaceholder("1,3,5-10").fill("4");
    await expect(selectedIn(rotated)).toHaveCount(1);
    await expect(rotated.locator("[data-page-id]").nth(3)).toHaveAttribute(
      "data-selected",
      "true",
    );
  });

  test("a blank page inserted in a gap is written at the size and turn of the page before it", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    // One file only: WebKit surfaces just the first of several back-to-back downloads.
    const sample = track(page, "sample.pdf");
    await sample
      .locator("header")
      .getByRole("button", { name: "Close file" })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close File" })
      .click();
    await expect(sample).toHaveCount(0);

    // The gap before page 3, i.e. after page 2 (400 x 600, /Rotate 90).
    await rotated.locator('[data-insert-before="3"]').click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(5);
    await expect(
      rotated.locator("[data-page-id]").nth(2).locator("[data-blank-page]"),
    ).toBeVisible();
    await expect(rotated).toContainText("edited");

    const download = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Download Files" }).click();
    const target = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "page-tracks-")),
      "rotated-pages.pdf",
    );
    await (await download).saveAs(target);

    const pdf = await PDFDocument.load(fs.readFileSync(target));
    expect(pdf.getPageCount()).toBe(5);
    const blank = pdf.getPage(2);
    expect(blank.getRotation().angle).toBe(90);
    const box = blank.getMediaBox();
    expect(Math.round(box.width)).toBe(400);
    expect(Math.round(box.height)).toBe(600);
  });

  test("the bar inserts a blank page after every selected page", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });
    const insertAfter = page.getByRole("button", {
      name: "Insert blank pages after selected pages",
    });
    await expect(insertAfter).toBeDisabled();

    await tiles.nth(1).click();
    await tiles.nth(3).click();
    await insertAfter.click();

    await expect(tiles).toHaveCount(6);
    await expect(tiles.nth(2).locator("[data-blank-page]")).toBeVisible();
    await expect(tiles.nth(5).locator("[data-blank-page]")).toBeVisible();
    await expect(
      track(page, "sample.pdf").locator("[data-page-id]"),
    ).toHaveCount(1);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(tiles).toHaveCount(4);
  });

  test("the gaps at either end of a track insert but do not split", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    await expect(rotated.locator('[data-split-before="1"]')).toHaveCount(0);
    await expect(rotated.locator('[data-split-before="5"]')).toHaveCount(0);

    await rotated.locator('[data-insert-before="1"]').click();
    await rotated.locator('[data-insert-before="6"]').click();

    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(6);
    await expect(tiles.first().locator("[data-blank-page]")).toBeVisible();
    await expect(tiles.last().locator("[data-blank-page]")).toBeVisible();
  });

  test("the insertion line marks where a right-to-left drag actually lands", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const tiles = rotated.locator("[data-page-id]");
    const second = tiles.nth(1);
    const secondId = await second.getAttribute("data-page-id");

    // Drag page 4 leftwards, crossing page 2's right half before settling on
    // its left half. The line must follow the pointer across the midpoint, not
    // stay where the tile was first entered.
    await dragPageOver(page, tiles.nth(3), second, 0.25);
    await expect(dropTarget(page)).toHaveAttribute(
      "data-page-id",
      secondId as string,
    );

    await page.mouse.up();

    // And the drop lands exactly where the line was: 180 ahead of 90.
    expect(await readRotations(rotated, 4)).toEqual([0, 180, 90, 270]);
  });

  test("the insertion line follows the pointer past a tile's midpoint", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const tiles = rotated.locator("[data-page-id]");
    const thirdId = await tiles.nth(2).getAttribute("data-page-id");

    // Settling on page 2's RIGHT half must mark page 3 instead, since the page
    // is inserted after page 2.
    await dragPageOver(page, tiles.nth(3), tiles.nth(1), 0.75);
    await expect(dropTarget(page)).toHaveAttribute(
      "data-page-id",
      thirdId as string,
    );

    await page.mouse.up();
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 180, 270]);
  });

  test("clicking pages accumulates the selection instead of replacing it", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });
    const selected = rotated.locator('[data-page-id][data-selected="true"]');

    await tiles.nth(0).click();
    await expect(selected).toHaveCount(1);

    // The second click must ADD, not move the selection onto page 2.
    await tiles.nth(1).click();
    await expect(selected).toHaveCount(2);

    // Clicking a selected page takes it back out again.
    await tiles.nth(1).click();
    await expect(selected).toHaveCount(1);
    await expect(tiles.nth(0)).toHaveAttribute("data-selected", "true");

    // Shift extends from the last clicked page across the whole run.
    await tiles.nth(3).click({ modifiers: ["Shift"] });
    await expect(selected).toHaveCount(4);

    // A selection spanning tracks is allowed too.
    const sample = track(page, "sample.pdf");
    await sample.locator("[data-page-id]").first().click();
    await expect(
      page.locator('[data-page-id][data-selected="true"]'),
    ).toHaveCount(5);
  });

  test("the bar's select all toggles, selecting every page then clearing", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    const selected = page.locator('[data-page-id][data-selected="true"]');
    const bar = page.locator(".workbench-bar");
    const selectAll = bar.getByRole("button", {
      name: "Select All",
      exact: true,
    });
    const deselectAll = bar.getByRole("button", {
      name: "Deselect All",
      exact: true,
    });

    await rotated.locator("[data-page-id]").first().click();
    await expect(deselectAll).toHaveCount(0);
    await selectAll.click();
    await expect(selected).toHaveCount(5);

    // With everything selected the same button offers the opposite.
    await deselectAll.click();
    await expect(selected).toHaveCount(0);
    await expect(selectAll).toBeVisible();
  });

  test("a bar action applies to every page the clicks accumulated", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    await tiles.nth(0).click();
    await tiles.nth(2).click();
    await page
      .getByRole("button", { name: "Rotate selected pages right" })
      .click();

    // Only the two clicked pages turn; the ones in between are untouched.
    expect(await readRotations(rotated, 4)).toEqual([90, 90, 0, 180]);
  });

  test("clicking the empty space around the pages deselects everything", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });
    const anySelected = page.locator('[data-page-id][data-selected="true"]');

    await tiles.nth(0).click();
    await tiles.nth(2).click();
    await expect(anySelected).toHaveCount(2);

    // The lane runs past its last page; that surface is not a page.
    const box = await rotated.locator("[data-track-lane]").boundingBox();
    if (!box) throw new Error("lane is not laid out");
    const last = await tiles.nth(3).boundingBox();
    if (!last) throw new Error("tile is not laid out");
    await page.mouse.click(
      (last.x + last.width + box.x + box.width) / 2,
      box.y + box.height / 2,
    );
    await expect(anySelected).toHaveCount(0);
  });

  test("a drag that lands on empty lane space keeps the moved selection", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });

    await tiles.nth(0).click();
    await tiles.nth(1).click();
    await expect(
      page.locator('[data-page-id][data-selected="true"]'),
    ).toHaveCount(2);

    // sample.pdf has one page, so the lane past it is empty space: the drop
    // releases over the lane, which is also where a deselect click would land.
    await dragPageOnto(
      page,
      tiles.nth(0),
      sample.locator("[data-page-id]").first(),
      0.9,
    );

    await expect(sample.locator("[data-page-id]")).toHaveCount(3);
    await expect(
      page.locator('[data-page-id][data-selected="true"]'),
    ).toHaveCount(2);
  });

  test("a long track mounts only a window of its pages", async ({ page }) => {
    // Built here rather than committed as a fixture: the point is the page
    // COUNT, and 300 pages of real PDF is a lot of bytes to carry in the repo.
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 300; i++) {
      doc
        .addPage([595, 842])
        .drawText(`page ${i}`, { x: 60, y: 700, size: 28, font });
    }
    const longPdf = path.join(os.tmpdir(), `tracks-long-${process.pid}.pdf`);
    fs.writeFileSync(longPdf, await doc.save());

    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/editor", {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await uploadFiles(page, longPdf);
      await dismissTourTooltip(page);
      await switchView(page, "Page Editor");

      await expect(page.locator("section[aria-label]").first()).toContainText(
        "300 pages",
        { timeout: 60_000 },
      );
      // A single file opens wrapped; this test is about the single-row window.
      await page.getByRole("button", { name: "Wrap pages" }).click();
      const lane = page.locator("[data-track-lane]");

      // Mounting all 300 is what made a click cost ~700ms and a drag ~300ms per
      // pointer move, since every tile is a dnd-kit draggable AND droppable.
      const mounted = await page.locator("[data-page-id]").count();
      expect(mounted).toBeGreaterThan(0);
      expect(mounted).toBeLessThan(40);

      // The window follows the lane's scroll rather than being a fixed prefix.
      const firstBefore = await page
        .locator("[data-page-id]")
        .first()
        .getAttribute("data-page-id");
      await lane.evaluate((el) => {
        el.scrollLeft = 9000;
      });
      await expect
        .poll(
          async () =>
            page.locator("[data-page-id]").first().getAttribute("data-page-id"),
          { timeout: 30_000 },
        )
        .not.toBe(firstBefore);
      expect(await page.locator("[data-page-id]").count()).toBeLessThan(40);
    } finally {
      fs.rmSync(longPdf, { force: true });
    }
  });

  test("a single file wraps on entry: rows, no horizontal scroll, still virtualised", async ({
    page,
  }) => {
    // Enough pages that one row overflows and a wrapped one spans many rows, so
    // both the no-scroll and the still-virtualised claims are actually tested.
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 300; i++) {
      doc
        .addPage([595, 842])
        .drawText(`page ${i}`, { x: 60, y: 700, size: 28, font });
    }
    const wrapPdf = path.join(os.tmpdir(), `tracks-wrap-${process.pid}.pdf`);
    fs.writeFileSync(wrapPdf, await doc.save());

    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/editor", {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await uploadFiles(page, wrapPdf);
      await dismissTourTooltip(page);
      await switchView(page, "Page Editor");

      const lane = page.locator("[data-track-lane]");
      await expect(page.locator("section[aria-label]").first()).toContainText(
        "300 pages",
        { timeout: 60_000 },
      );

      // One file, so the editor opens wrapped: the lane doesn't scroll
      // horizontally (overflow-x visible), it grows downward instead.
      await expect
        .poll(() => lane.evaluate((el) => getComputedStyle(el).overflowX), {
          timeout: 30_000,
        })
        .toBe("visible");

      // The pages occupy more than one row (distinct vertical offsets).
      await expect
        .poll(
          () =>
            page
              .locator("[data-page-id]")
              .evaluateAll(
                (nodes) =>
                  new Set(
                    nodes.map((n) => Math.round((n as HTMLElement).offsetTop)),
                  ).size,
              ),
          { timeout: 30_000 },
        )
        .toBeGreaterThan(1);

      // Still virtualised: a 300-page track mounts only a window, not all of it.
      const mounted = await page.locator("[data-page-id]").count();
      expect(mounted).toBeGreaterThan(0);
      expect(mounted).toBeLessThan(200);

      // A hovered page's pill hangs below it, but stops at the next row.
      const first = page.locator("[data-page-id]").first();
      await first.hover();
      // A page's controls follow it in once it has rendered.
      await expect(
        first.locator('[data-hover-action-menu="true"]'),
      ).toBeAttached();
      const overlap = await first.evaluate((tile) => {
        const pill = tile.querySelector('[class*="pagePill"]');
        const box = tile.getBoundingClientRect();
        const below = [...document.querySelectorAll("[data-page-id]")].find(
          (other) => other.getBoundingClientRect().top > box.bottom,
        );
        if (!pill || !below) throw new Error("no pill, or no second row");
        return (
          pill.getBoundingClientRect().bottom -
          below.getBoundingClientRect().top
        );
      });
      expect(overlap).toBeLessThanOrEqual(0.5);

      // Toggling off drops back to a single scrolling row (overflow-x auto),
      // wider than the lane.
      await page.getByRole("button", { name: "Wrap pages" }).click();
      await expect
        .poll(() => lane.evaluate((el) => getComputedStyle(el).overflowX), {
          timeout: 30_000,
        })
        .toBe("auto");
      await expect
        .poll(
          () => lane.evaluate((el) => el.scrollWidth > el.clientWidth + 1),
          {
            timeout: 30_000,
          },
        )
        .toBe(true);
    } finally {
      fs.rmSync(wrapPdf, { force: true });
    }
  });

  test("several files open unwrapped, in scrolling rows", async ({ page }) => {
    // A long track so a single row overflows; paired with a second file so the
    // editor sees more than one and leaves wrapping off.
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 60; i++) {
      doc
        .addPage([595, 842])
        .drawText(`page ${i}`, { x: 60, y: 700, size: 28, font });
    }
    const longPdf = path.join(os.tmpdir(), `tracks-multi-${process.pid}.pdf`);
    fs.writeFileSync(longPdf, await doc.save());

    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/editor", {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await uploadFiles(page, [longPdf, SAMPLE_PDF]);
      await dismissTourTooltip(page);
      await switchView(page, "Page Editor");

      const longTrack = track(page, path.basename(longPdf));
      await expect(longTrack).toContainText("60 pages", { timeout: 60_000 });

      // Two files: the long track stays in a single horizontally scrolling row.
      const lane = longTrack.locator("[data-track-lane]");
      await expect
        .poll(
          () => lane.evaluate((el) => el.scrollWidth > el.clientWidth + 1),
          {
            timeout: 30_000,
          },
        )
        .toBe(true);
    } finally {
      fs.rmSync(longPdf, { force: true });
    }
  });

  test("collapsing a track hides its pages, and the header keeps the count", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });

    await rotated
      .getByRole("button", { name: "Collapse", exact: true })
      .click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(0);
    // The header, with its page count, stays visible while collapsed.
    await expect(rotated).toContainText("4 pages");

    await rotated.getByRole("button", { name: "Expand", exact: true }).click();
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4);
  });

  test("zooming scales the pages while the header keeps its size", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const firstTile = rotated.locator("[data-page-id]").first();
    await expect(firstTile).toBeVisible({ timeout: 30_000 });

    const pageNumber = firstTile.locator("[data-page-index]");
    const fontSize = () =>
      pageNumber.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

    const tileBefore = await firstTile.boundingBox();
    const headerBefore = await rotated.locator("header").boundingBox();
    const fontBefore = await fontSize();
    if (!tileBefore || !headerBefore) throw new Error("track is not laid out");

    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();

    // The page tile grows...
    await expect
      .poll(async () => (await firstTile.boundingBox())?.width ?? 0, {
        timeout: 30_000,
      })
      .toBeGreaterThan(tileBefore.width + 1);

    // ...and so does the page number...
    await expect
      .poll(fontSize, { timeout: 30_000 })
      .toBeGreaterThan(fontBefore);

    // ...while the header (UI chrome) keeps its height.
    const headerAfter = await rotated.locator("header").boundingBox();
    expect(Math.round(headerAfter?.height ?? 0)).toBe(
      Math.round(headerBefore.height),
    );
  });

  test("pinching zooms in until one page fills the lane, keeping the page under the pointer", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    const second = tiles.nth(1);
    await expect(second).toBeVisible({ timeout: 30_000 });
    const box = await second.boundingBox();
    if (!box) throw new Error("tile is not laid out");
    const secondId = await second.getAttribute("data-page-id");

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await pinchToOnePagePerRow(page, rotated);

    const pageUnderPointer = () =>
      page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest("[data-page-id]")
            ?.getAttribute("data-page-id") ?? null,
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      );
    // Polled: WebKit on Linux can acknowledge a wheel event before the page
    // has handled it, so the last zoom step may still be landing here.
    await expect.poll(pageUnderPointer, { timeout: 10_000 }).toBe(secondId);

    // The page grows with its tile past its thumbnail's own size, from a
    // sharper render, even at a device pixel ratio of 1.
    await expect
      .poll(
        () =>
          second.evaluate((tile) => {
            const image = tile.querySelector("img");
            const box = image?.closest("span")?.parentElement;
            if (!image || !box) return 0;
            const shown = image.getBoundingClientRect();
            const room = box.getBoundingClientRect();
            return Math.max(
              shown.width / room.width,
              shown.height / room.height,
            );
          }),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0.95);
    // Still there once the zoom has settled, not only on the first match.
    expect(await pageUnderPointer()).toBe(secondId);
  });

  test("at one page per row, pages scrolled into view never show smaller than their tile", async ({
    page,
  }) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 30; i++) doc.addPage([612, 792]);
    const pdf = path.join(os.tmpdir(), `tracks-scroll-${process.pid}.pdf`);
    fs.writeFileSync(pdf, await doc.save());
    try {
      // Wide enough that a page filling the lane is larger than its thumbnail.
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto("/editor", {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await uploadFiles(page, pdf);
      await dismissTourTooltip(page);
      await switchView(page, "Page Editor");
      const lane = page.locator("section[aria-label]").first();
      const tiles = lane.locator("[data-page-id]");
      await expect(tiles.first().locator("img")).toBeVisible({
        timeout: 60_000,
      });

      const start = await tiles.first().boundingBox();
      if (!start) throw new Error("tile is not laid out");
      await page.mouse.move(start.x + start.width / 2, start.y + 100);
      await pinchToOnePagePerRow(page, lane);

      // Every frame, the smallest share of its tile any page on screen fills.
      await page.evaluate(() => {
        const state = { smallest: 1 };
        Object.assign(window, { __pageFill: state });
        const sample = () => {
          for (const tile of document.querySelectorAll("[data-page-id]")) {
            const image = tile.querySelector("img");
            const box = tile.getBoundingClientRect();
            if (!image || box.bottom < 0 || box.top > innerHeight) continue;
            const fill = image.getBoundingClientRect().width / box.width;
            state.smallest = Math.min(state.smallest, fill);
          }
          requestAnimationFrame(sample);
        };
        sample();
      });
      for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 400);
      // Past a dozen pages, each mounted as it scrolled into view.
      await expect
        .poll(() =>
          lane.evaluate((section) => {
            let node: Element | null = section;
            while (node && node.scrollTop === 0) node = node.parentElement;
            return node?.scrollTop ?? 0;
          }),
        )
        .toBeGreaterThan(12_000);

      const smallest = await page.evaluate(
        () =>
          (window as unknown as { __pageFill: { smallest: number } }).__pageFill
            .smallest,
      );
      expect(smallest).toBeGreaterThan(0.95);
    } finally {
      fs.rmSync(pdf, { force: true });
    }
  });

  test("a pinch changes the zoom a whole column at a time, and a small one not at all", async ({
    page,
  }) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 30; i++) doc.addPage([612, 792]);
    const pdf = path.join(os.tmpdir(), `tracks-columns-${process.pid}.pdf`);
    fs.writeFileSync(pdf, await doc.save());
    try {
      await page.goto("/editor", {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await uploadFiles(page, pdf);
      await dismissTourTooltip(page);
      await switchView(page, "Page Editor");
      const tiles = page.locator("[data-page-id]");
      await expect(tiles.first().locator("img")).toBeVisible({
        timeout: 60_000,
      });
      const layout = () =>
        tiles.evaluateAll((nodes) => {
          const boxes = nodes.map((node) => node.getBoundingClientRect());
          return {
            columns: new Set(boxes.map((box) => Math.round(box.left))).size,
            width: Math.round(boxes[0].width),
          };
        });
      const start = await layout();
      expect(start.columns).toBeGreaterThan(2);
      const marked = await tiles.evaluateAll((nodes) => {
        for (const node of nodes) node.setAttribute("data-kept", "");
        return nodes.length;
      });

      const box = await tiles.first().boundingBox();
      if (!box) throw new Error("tile is not laid out");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.down("Control");
      // Just short of a step. The next pinch, the other way, starts over, so
      // one step out proves these were handled and left the pages alone.
      await page.mouse.wheel(0, -15);
      await page.mouse.wheel(0, -10);
      await page.mouse.wheel(0, 40);
      await expect
        .poll(async () => (await layout()).columns)
        .toBe(start.columns + 1);
      await page.keyboard.up("Control");
      // Moved to other rows, not built again, which is slow on a long document.
      await expect(page.locator("[data-kept]")).toHaveCount(marked);

      const zoomIn = page.getByRole("button", { name: "Zoom in" });
      await zoomIn.click();
      await expect
        .poll(async () => (await layout()).columns)
        .toBe(start.columns);
      await zoomIn.click();
      await expect
        .poll(async () => (await layout()).columns)
        .toBe(start.columns - 1);
      expect((await layout()).width).toBeGreaterThan(start.width);
    } finally {
      fs.rmSync(pdf, { force: true });
    }
  });

  test("the column count on the wrap button sets the columns and turns wrapping on", async ({
    page,
  }) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 30; i++) doc.addPage([612, 792]);
    const pdf = path.join(os.tmpdir(), `tracks-count-${process.pid}.pdf`);
    fs.writeFileSync(pdf, await doc.save());
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/editor", {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await uploadFiles(page, pdf);
      await dismissTourTooltip(page);
      await switchView(page, "Page Editor");
      const tiles = page.locator("[data-page-id]");
      await expect(tiles.first().locator("img")).toBeVisible({
        timeout: 60_000,
      });
      // The pages sharing the first one's row.
      const columnsShown = () =>
        tiles.evaluateAll((nodes) => {
          const tops = nodes.map((node) => node.getBoundingClientRect().top);
          return tops.filter((top) => Math.abs(top - tops[0]) < 1).length;
        });
      const natural = await columnsShown();

      const wrap = page.getByRole("button", { name: "Wrap pages" });
      const count = page.getByRole("textbox", { name: "Columns" });
      await wrap.hover();
      await expect(count).toHaveValue(String(natural));

      await count.click();
      // The input selects its number just after the click, to be typed over.
      await expect
        .poll(() =>
          count.evaluate(
            (input: HTMLInputElement) =>
              (input.selectionEnd ?? 0) - (input.selectionStart ?? 0),
          ),
        )
        .toBeGreaterThan(0);
      await page.keyboard.type("3");
      await expect.poll(columnsShown).toBe(3);
      await expect(count).toHaveValue("3");

      // Off: nothing to count, only what wrapping would give.
      await wrap.click();
      await expect(wrap).toHaveAttribute("aria-pressed", "false");
      await expect(count).toHaveValue("");
      await expect(count).toHaveAttribute("placeholder", String(natural));

      await count.click();
      await page.keyboard.type("2");
      await expect(wrap).toHaveAttribute("aria-pressed", "true");
      await expect.poll(columnsShown).toBe(2);
    } finally {
      fs.rmSync(pdf, { force: true });
    }
  });

  test("a single page zooms smoothly out until it is whole in the view, then to two columns", async ({
    page,
  }) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 30; i++) doc.addPage([612, 792]);
    const pdf = path.join(os.tmpdir(), `tracks-single-${process.pid}.pdf`);
    fs.writeFileSync(pdf, await doc.save());
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/editor", {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await uploadFiles(page, pdf);
      await dismissTourTooltip(page);
      await switchView(page, "Page Editor");
      const lane = page.locator("section[aria-label]").first();
      const sixth = lane.locator("[data-page-id]").nth(5);
      await expect(sixth.locator("img")).toBeVisible({ timeout: 60_000 });
      const pageId = await sixth.getAttribute("data-page-id");
      const box = await sixth.boundingBox();
      if (!box) throw new Error("tile is not laid out");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

      // Found afresh each time: a page changing rows gets a new element.
      const look = () =>
        page.evaluate((id) => {
          const element = document.querySelector(`[data-page-id="${id}"]`);
          if (!element) throw new Error("the page is not rendered");
          let view: Element | null = element.parentElement;
          while (view && getComputedStyle(view).overflowY !== "auto") {
            view = view.parentElement;
          }
          if (!view) throw new Error("the page has no scroller");
          const room = view.getBoundingClientRect();
          const areaOf = (tile: Element) =>
            tile.querySelector("[data-page-area]")!.getBoundingClientRect();
          const isWhole = (area: DOMRect) =>
            area.top >= room.top && area.bottom <= room.bottom;
          return {
            width: areaOf(element).width,
            whole: isWhole(areaOf(element)),
            anyWhole: [...document.querySelectorAll("[data-page-id]")].some(
              (tile) => isWhole(areaOf(tile)),
            ),
            columns: new Set(
              [...document.querySelectorAll("[data-page-id]")].map((other) =>
                Math.round(other.getBoundingClientRect().left),
              ),
            ).size,
          };
        }, pageId);
      const zoomIn = page.getByRole("button", { name: "Zoom in" });
      await page.keyboard.down("Control");
      await expect
        .poll(
          async () => {
            await page.mouse.wheel(0, -25);
            return zoomIn.isDisabled();
          },
          { timeout: 30_000, intervals: [20] },
        )
        .toBe(true);
      const fullWidth = (await look()).width;
      expect((await look()).whole).toBe(false);

      // A nudge too small to change columns still scales a single page.
      await page.mouse.wheel(0, 5);
      await expect
        .poll(async () => (await look()).width)
        .toBeLessThan(fullWidth - 1);
      expect((await look()).columns).toBe(1);

      await expect
        .poll(
          async () => {
            await page.mouse.wheel(0, 4);
            return (await look()).whole;
          },
          { timeout: 30_000, intervals: [20] },
        )
        .toBe(true);
      expect((await look()).columns).toBe(1);

      await expect
        .poll(
          async () => {
            await page.mouse.wheel(0, 4);
            return (await look()).columns;
          },
          { timeout: 30_000, intervals: [20] },
        )
        .toBe(2);
      await page.keyboard.up("Control");

      // The buttons stop at the whole page, then at full width. They zoom on
      // the middle of the view, here the gap between two pages, so either of
      // the two can be the one shown.
      await zoomIn.click();
      await expect.poll(look).toMatchObject({ columns: 1, anyWhole: true });
      await zoomIn.click();
      await expect
        .poll(async () => (await look()).width)
        .toBeCloseTo(fullWidth, 0);
      await expect(zoomIn).toBeDisabled();
    } finally {
      fs.rmSync(pdf, { force: true });
    }
  });

  test("the hover controls scale with the page on zoom", async ({ page }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const firstTile = rotated.locator("[data-page-id]").first();
    await expect(firstTile).toBeVisible({ timeout: 30_000 });

    const pill = firstTile.locator('[data-hover-action-menu="true"]');
    const pillBefore = await pill.boundingBox();
    if (!pillBefore) throw new Error("hover controls are not laid out");

    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();

    // The pill grows with the page, so its buttons stay proportionate.
    await expect
      .poll(async () => (await pill.boundingBox())?.width ?? 0, {
        timeout: 30_000,
      })
      .toBeGreaterThan(pillBefore.width + 1);
  });

  test("the hover controls of a row's first and last pages stay inside the track", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });

    await page.getByRole("button", { name: "Wrap pages" }).click();
    const zoomIn = page.getByRole("button", { name: "Zoom in" });
    const rowLength = () =>
      tiles.evaluateAll((nodes) => {
        const tops = nodes.map((node) => node.getBoundingClientRect().top);
        return tops.filter((top) => Math.abs(top - tops[0]) < 1).length;
      });
    await expect
      .poll(
        async () => {
          const length = await rowLength();
          if (length > 2) await zoomIn.click();
          return length;
        },
        { intervals: [100] },
      )
      .toBe(2);

    const edges = await rotated.boundingBox();
    if (!edges) throw new Error("track not laid out");
    for (const index of [0, 1]) {
      await tiles.nth(index).hover();
      const pill = tiles.nth(index).locator('[data-hover-action-menu="true"]');
      const box = await pill.boundingBox();
      if (!box) throw new Error("hover controls are not laid out");
      expect(box.x).toBeGreaterThanOrEqual(edges.x);
      expect(box.x + box.width).toBeLessThanOrEqual(edges.x + edges.width);
    }
  });

  test("the page's view button opens a large preview of that page", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const firstTile = rotated.locator("[data-page-id]").first();
    await expect(firstTile).toBeVisible({ timeout: 30_000 });

    await firstTile.hover();
    await firstTile.getByRole("button", { name: "View page" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Page 1 of 4");
    await expect(dialog.locator("img")).toBeVisible({ timeout: 30_000 });

    // Previous is disabled on the first page; Next pages forward.
    await expect(
      dialog.getByRole("button", { name: "Previous page" }),
    ).toBeDisabled();
    await dialog.getByRole("button", { name: "Next page" }).click();
    await expect(dialog).toContainText("Page 2 of 4");

    // Viewing must not select the page: the modal portals to the body but is a
    // React child of the track, so its events must not bubble to the tiles.
    const anySelected = page.locator('[data-page-id][data-selected="true"]');
    await expect(anySelected).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(anySelected).toHaveCount(0);
  });

  test("splitting a track immediately makes a second track, pending until save", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    expect(await trackOrder(page)).toEqual(["rotated-pages.pdf", "sample.pdf"]);

    // Split so page 3 starts a new track, via the handle in the gap before it.
    await rotated.locator('[data-split-before="3"]').click();

    // A new track appears at once, right after the one it came from.
    await expect
      .poll(() => trackOrder(page), { timeout: 30_000 })
      .toEqual(["rotated-pages.pdf", "rotated-pages_split.pdf", "sample.pdf"]);

    // The original keeps pages 1-2; the split holds 3-4.
    await expect(rotated.locator("[data-page-id]")).toHaveCount(2);
    const split = track(page, "rotated-pages_split.pdf");
    await expect(split.locator("[data-page-id]")).toHaveCount(2);

    // Both halves are pending edits, not yet written.
    await expect(rotated).toContainText("edited");
    await expect(split).toContainText("edited");

    // Undo restores the single track.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect
      .poll(() => trackOrder(page), { timeout: 30_000 })
      .toEqual(["rotated-pages.pdf", "sample.pdf"]);
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4);
  });

  test("saving a split writes the new half to its own file", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });

    await rotated.locator('[data-split-before="3"]').click();
    const split = track(page, "rotated-pages_split.pdf");
    await expect(split.locator("[data-page-id]")).toHaveCount(2, {
      timeout: 30_000,
    });

    const saveButton = page.getByRole("button", {
      name: "Save changes to all files",
    });
    await expect(saveButton).toBeEnabled();
    await saveButton.click();

    // The split becomes a real, separate active file that stays as its own
    // track (it must not vanish on save), and nothing is left pending.
    await expect(split).toBeVisible({ timeout: 60_000 });
    await expect(split.locator("[data-page-id]")).toHaveCount(2);
    await expect(saveButton).toBeDisabled({ timeout: 60_000 });
    await expect(page.getByTestId("page-tracks")).not.toContainText("edited");
    // It is a real workbench file now, listed in the sidebar.
    await expect(
      page.getByText("rotated-pages_split.pdf", { exact: true }).first(),
    ).toBeVisible();
  });

  test("the eye opens that track's file in the viewer", async ({ page }) => {
    await openPageEditor(page);
    const sample = track(page, "sample.pdf");
    await expect(sample.locator("[data-page-id]")).toHaveCount(1, {
      timeout: 30_000,
    });

    // Second track, so landing on the first file would look like success.
    await sample.getByRole("button", { name: "Open in Viewer" }).click();

    await expect(page.getByTestId("page-tracks")).toHaveCount(0);
    await expect(viewerActiveFile(page)).toHaveText("sample.pdf");
  });

  test("the eye prompts when edits are pending, then views the saved version", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });

    // Dirty the very file being opened: the save gives it a new id, so the
    // viewer target has to follow the version bump.
    const last = tiles.nth(3);
    await last.hover();
    await last.getByRole("button", { name: "Delete page" }).click();
    await expect(tiles).toHaveCount(3);

    await rotated.getByRole("button", { name: "Open in Viewer" }).click();

    await expect(
      page.getByRole("heading", { name: "Unsaved Changes" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Save & Leave" }).click();

    // Landed in the viewer on the file the eye named. Saving gives every
    // changed file a NEW id, and the viewer drops an active file that has left
    // the workbench, so this only holds if the target is re-pointed.
    await expect(page.getByTestId("page-tracks")).toHaveCount(0, {
      timeout: 90_000,
    });
    await expect(viewerActiveFile(page)).toHaveText("rotated-pages.pdf", {
      timeout: 60_000,
    });

    // And the pending edit was written rather than dropped.
    await switchView(page, "Page Editor");
    const saved = track(page, "rotated-pages.pdf");
    await expect(saved).toContainText("v2", { timeout: 90_000 });
    await expect(saved.locator("[data-page-id]")).toHaveCount(3);
  });

  test("dragging a track header reorders the tracks", async ({ page }) => {
    await openPageEditor(page);
    await expect(
      track(page, "sample.pdf").locator("[data-page-id]"),
    ).toHaveCount(1, { timeout: 30_000 });
    expect(await trackOrder(page)).toEqual(["rotated-pages.pdf", "sample.pdf"]);

    // Drop sample.pdf on the top half of rotated-pages.pdf: above it.
    await dragTrackOnto(page, "sample.pdf", "rotated-pages.pdf", 0.2);
    await expect
      .poll(async () => trackOrder(page), { timeout: 30_000 })
      .toEqual(["sample.pdf", "rotated-pages.pdf"]);

    // Pages stayed with their own files rather than moving between tracks.
    await expect(
      track(page, "sample.pdf").locator("[data-page-id]"),
    ).toHaveCount(1);
    await expect(
      track(page, "rotated-pages.pdf").locator("[data-page-id]"),
    ).toHaveCount(4);
    await expect(track(page, "rotated-pages.pdf")).not.toContainText("edited");
  });

  test("reordering tracks keeps pending page edits and their undo history", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });

    const last = tiles.nth(3);
    await last.hover();
    await last.getByRole("button", { name: "Delete page" }).click();
    await expect(tiles).toHaveCount(3);

    await dragTrackOnto(page, "sample.pdf", "rotated-pages.pdf", 0.2);
    await expect
      .poll(async () => trackOrder(page), { timeout: 30_000 })
      .toEqual(["sample.pdf", "rotated-pages.pdf"]);

    // The edit is still pending, not silently re-baselined by the reorder.
    const moved = track(page, "rotated-pages.pdf");
    await expect(moved.locator("[data-page-id]")).toHaveCount(3);
    await expect(moved).toContainText("edited");

    // And it is still undoable. The toolbar re-renders on the reorder, so a
    // single click can be dropped mid-render; retry until it lands (undoing
    // past the baseline is a no-op, so an extra click is harmless).
    const undo = page.getByRole("button", { name: "Undo" });
    await expect
      .poll(
        async () => {
          if ((await moved.locator("[data-page-id]").count()) === 4) return 4;
          await undo.click();
          return moved.locator("[data-page-id]").count();
        },
        { timeout: 30_000 },
      )
      .toBe(4);
    await expect(moved).not.toContainText("edited");
  });
});
