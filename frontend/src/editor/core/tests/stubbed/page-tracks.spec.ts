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
const COMPARE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/compare_sample_a.pdf",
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
 * The track as shown during a drag: each page's rotation, with "gap" where a
 * dragged page will land. A page whose thumbnail has not loaded reads NaN.
 */
async function readShownOrder(lane: import("@playwright/test").Locator) {
  return lane
    .locator("[data-page-id]")
    .evaluateAll((nodes) =>
      nodes.map((node) =>
        node.hasAttribute("data-drag-gap")
          ? "gap"
          : Number(
              node
                .querySelector("img[data-original-rotation]")
                ?.getAttribute("data-original-rotation"),
            ),
      ),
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

/**
 * Waits until the track holding `anchorId` shows `pageId` right beside it. The
 * pages reorder while the drag is still held, so this reads the live preview.
 */
async function expectShownBeside(
  page: import("@playwright/test").Page,
  pageId: string | null,
  anchorId: string | null,
  side: "before" | "after",
) {
  await expect
    .poll(() =>
      page.locator(`[data-page-id="${anchorId}"]`).evaluate((tile, side) => {
        const ids = Array.from(
          tile
            .closest("[data-track-lane]")
            ?.querySelectorAll("[data-page-id]") ?? [],
          (t) => t.getAttribute("data-page-id"),
        );
        const at = ids.indexOf(tile.getAttribute("data-page-id"));
        return ids[side === "before" ? at - 1 : at + 1] ?? null;
      }, side),
    )
    .toBe(pageId);
}

/**
 * Releases once the preview shows the page beside `to`: the hovered target can
 * trail the last pointer move, so releasing at once can land a slot short.
 */
async function dragPageOnto(
  page: import("@playwright/test").Page,
  from: import("@playwright/test").Locator,
  to: import("@playwright/test").Locator,
  fractionAcross = 0.25,
) {
  // Positional locators re-resolve as the pages make room, so pin the ids.
  const fromId = await from.getAttribute("data-page-id");
  const toId = await to.getAttribute("data-page-id");
  await dragPageOver(page, from, to, fractionAcross);
  await expectShownBeside(
    page,
    fromId,
    toId,
    fractionAcross < 0.5 ? "before" : "after",
  );
  await page.mouse.up();
}

/**
 * Moves the held pointer to (x, y) and releases it after the render that move
 * causes but before dnd-kit's onDragMove for it runs. React runs a move's
 * effects in a later task than its commit, and the browser can deliver a real
 * release in between. The release goes out on the first style change in the
 * page that sets a translate3d transform, which is the drag overlay following
 * the move.
 */
async function releaseBeforeMoveIsHandled(
  page: import("@playwright/test").Page,
  x: number,
  y: number,
) {
  await page.evaluate(
    ({ x, y }) =>
      new Promise<void>((resolve, reject) => {
        const init = { clientX: x, clientY: y, bubbles: true };
        const target = document.elementFromPoint(x, y) ?? document.body;
        const overlayMoved = new MutationObserver((records) => {
          const moved = records.some((record) =>
            (record.target as HTMLElement).style.transform.includes(
              "translate3d",
            ),
          );
          if (!moved) return;
          overlayMoved.disconnect();
          clearTimeout(giveUp);
          target.dispatchEvent(new PointerEvent("pointerup", init));
          resolve();
        });
        const giveUp = setTimeout(() => {
          overlayMoved.disconnect();
          reject(new Error("the drag overlay did not move"));
        }, 5_000);
        overlayMoved.observe(document.body, {
          attributes: true,
          attributeFilter: ["style"],
          subtree: true,
        });
        target.dispatchEvent(new PointerEvent("pointermove", init));
      }),
    { x, y },
  );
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
  const fromId = await from.getAttribute("data-page-id");
  const leftId = await leftTile.getAttribute("data-page-id");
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
  await expectShownBeside(page, fromId, leftId, "after");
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

/**
 * Opens a generated eight-page PDF, then `others`, with the pages wrapped:
 * seven fill a row and the eighth sits alone on a second one, which goes as
 * soon as that page is shown in another track. Returns the eight-page track.
 */
async function openWrappedEightPages(
  page: import("@playwright/test").Page,
  others: string[],
) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 8; i++) {
    doc
      .addPage([595, 842])
      .drawText(`page ${i}`, { x: 60, y: 700, size: 28, font });
  }
  const eightPdf = test.info().outputPath("eight-pages.pdf");
  fs.writeFileSync(eightPdf, await doc.save());

  await page.goto("/editor", {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await uploadFiles(page, [eightPdf, ...others]);
  await dismissTourTooltip(page);
  await switchView(page, "Page Editor");
  const eight = track(page, "eight-pages.pdf");
  const tiles = eight.locator("[data-page-id]");
  await expect(tiles).toHaveCount(8, { timeout: 30_000 });
  await page.getByRole("button", { name: "Wrap pages" }).click();

  const seventh = await tiles.nth(6).boundingBox();
  const last = await tiles.nth(7).boundingBox();
  if (!seventh || !last) throw new Error("pages are not laid out");
  expect(last.y).toBeGreaterThan(seventh.y);
  return eight;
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

  test("the other pages open a gap where a dragged page will land, and the drop fills it", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    // Drag page 4 leftwards onto page 2's left half. Before the release the
    // track already holds a gap for it ahead of 90.
    const tiles = rotated.locator("[data-page-id]");
    await dragPageOver(page, tiles.nth(3), tiles.nth(1), 0.25);
    await expect
      .poll(() => readShownOrder(rotated))
      .toEqual([0, "gap", 90, 270]);

    await page.mouse.up();
    expect(await readRotations(rotated, 4)).toEqual([0, 180, 90, 270]);
  });

  test("the gap follows the pointer past a tile's midpoint", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    // Settling on page 2's right half opens the gap after it, not before.
    const tiles = rotated.locator("[data-page-id]");
    await dragPageOver(page, tiles.nth(3), tiles.nth(1), 0.75);
    await expect
      .poll(() => readShownOrder(rotated))
      .toEqual([0, 90, "gap", 270]);

    await page.mouse.up();
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 180, 270]);
  });

  test("the dragged page's thumbnail travels with the pointer", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const tiles = rotated.locator("[data-page-id]");
    const target = await tiles.nth(1).boundingBox();
    if (!target) throw new Error("drag endpoints are not laid out");
    await dragPageOver(page, tiles.nth(3), tiles.nth(1), 0.25);

    const preview = page.getByTestId("page-drag-preview");
    await expect(
      preview.locator("img[data-original-rotation]"),
    ).toHaveAttribute("data-original-rotation", "180");
    await expect(preview).not.toHaveAttribute("data-stacked");

    // The page was grabbed at its centre, so it stays centred on the pointer.
    const shown = await preview.boundingBox();
    if (!shown) throw new Error("drag preview is not laid out");
    expect(
      Math.abs(shown.x + shown.width / 2 - (target.x + target.width * 0.25)),
    ).toBeLessThan(4);
    expect(
      Math.abs(shown.y + shown.height / 2 - (target.y + target.height / 2)),
    ).toBeLessThan(4);

    await page.mouse.up();
    await expect(preview).toHaveCount(0);
  });

  test("several dragged pages travel as a stack and open a single gap", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    const tiles = rotated.locator("[data-page-id]");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    await tiles.nth(0).click();
    await tiles.nth(2).click();
    await dragPageOver(
      page,
      tiles.nth(0),
      sample.locator("[data-page-id]").first(),
      0.25,
    );

    const preview = page.getByTestId("page-drag-preview");
    await expect(preview).toHaveAttribute("data-stacked", "true");
    await expect(preview).toContainText("2 pages");
    await expect(
      preview.locator("img[data-original-rotation]"),
    ).toHaveAttribute("data-original-rotation", "0");

    // The selected pages leave their places, and the target track opens one
    // slot for all of them ahead of its page.
    await expect.poll(() => readShownOrder(sample)).toEqual(["gap", 0]);
    await expect.poll(() => readShownOrder(rotated)).toEqual([90, 180]);

    await page.mouse.up();
    expect(await readRotations(sample, 3)).toEqual([0, 270, 0]);
    expect(await readRotations(rotated, 2)).toEqual([90, 180]);
  });

  test("a page dragged up to the toolbar is drawn over it", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = rotated.locator("[data-page-id]");
    const source = await tiles.nth(2).boundingBox();
    const bar = await page.locator(".workbench-bar-lanes").boundingBox();
    if (!source || !bar) throw new Error("drag endpoints are not laid out");

    const x = source.x + source.width / 2;
    const y = source.y + source.height / 2;
    const barY = bar.y + bar.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (const step of [0.3, 0.6, 1]) {
      await page.mouse.move(x, y + (barY - y) * step, { steps: 6 });
    }

    const preview = page.getByTestId("page-drag-preview");
    await expect(preview).toBeVisible();
    const onTop = await preview.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return hit != null && node.contains(hit);
    });
    expect(onTop).toBe(true);

    await page.mouse.up();
  });

  test("a stack picked up by its last page stays on the pointer", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    const tiles = rotated.locator("[data-page-id]");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    await tiles.nth(0).click();
    await tiles.nth(1).click();
    await tiles.nth(3).click();
    const landing = sample.locator("[data-page-id]").first();
    const target = await landing.boundingBox();
    if (!target) throw new Error("drag endpoints are not laid out");
    await dragPageOver(page, tiles.nth(3), landing, 0.25);

    const preview = page.getByTestId("page-drag-preview");
    await expect(preview).toContainText("3 pages");
    const shown = await preview.boundingBox();
    if (!shown) throw new Error("drag preview is not laid out");
    expect(
      Math.abs(shown.x + shown.width / 2 - (target.x + target.width * 0.25)),
    ).toBeLessThan(4);
    expect(
      Math.abs(shown.y + shown.height / 2 - (target.y + target.height / 2)),
    ).toBeLessThan(4);

    await page.mouse.up();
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

  test("a selection can be dropped onto a track whose pages are all selected", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    const tiles = rotated.locator("[data-page-id]");
    await expect(tiles).toHaveCount(4, { timeout: 30_000 });

    await tiles.nth(0).click();
    await sample.locator("[data-page-id]").first().click();
    await expect(
      page.locator('[data-page-id][data-selected="true"]'),
    ).toHaveCount(2);

    await dragPageOver(
      page,
      tiles.nth(0),
      sample.locator("[data-page-id]").first(),
      0.75,
    );
    await expect.poll(() => readShownOrder(sample)).toEqual(["gap"]);
    await page.mouse.up();

    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    await expect(rotated.locator("[data-page-id]")).toHaveCount(3);
  });

  test("a release right after the pointer crosses into another track lands there", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const tiles = rotated.locator("[data-page-id]");
    const target = await sample.locator("[data-page-id]").boundingBox();
    if (!target) throw new Error("drag endpoints are not laid out");
    await dragPageOver(page, tiles.nth(3), tiles.nth(1), 0.25);
    await expect
      .poll(() => readShownOrder(rotated))
      .toEqual([0, "gap", 90, 270]);

    // One move takes the pointer from one track's page to the other's, and
    // nothing moves again before the release.
    await page.mouse.move(
      target.x + target.width * 0.25,
      target.y + target.height / 2,
    );
    await expect(sample.locator("[data-page-id]")).toHaveCount(2, {
      timeout: 5_000,
    });
    await page.mouse.up();

    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    expect(await readRotations(rotated, 3)).toEqual([0, 90, 270]);
  });

  test("a release that beats the last move's handler lands under the pointer", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const tiles = rotated.locator("[data-page-id]");
    const target = await sample.locator("[data-page-id]").boundingBox();
    if (!target) throw new Error("drag endpoints are not laid out");
    await dragPageOver(page, tiles.nth(3), tiles.nth(1), 0.25);
    await expect
      .poll(() => readShownOrder(rotated))
      .toEqual([0, "gap", 90, 270]);

    await releaseBeforeMoveIsHandled(
      page,
      target.x + target.width * 0.25,
      target.y + target.height / 2,
    );

    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    expect(await readRotations(rotated, 3)).toEqual([0, 90, 270]);
  });

  test("a release that beats the first move's handler lands under the pointer", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const tiles = rotated.locator("[data-page-id]");
    const source = await tiles.nth(3).boundingBox();
    const target = await sample.locator("[data-page-id]").boundingBox();
    if (!source || !target) throw new Error("drag endpoints are not laid out");
    const x = source.x + source.width / 2;
    const y = source.y + source.height / 2;
    // One step past the activation distance starts the drag, and dnd-kit
    // reports no move for it. The picked-up page leaves a gap once the drag
    // is on.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y);
    await expect(tiles.nth(3)).toHaveAttribute("data-drag-gap", "true");

    await releaseBeforeMoveIsHandled(
      page,
      target.x + target.width * 0.25,
      target.y + target.height / 2,
    );

    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    expect(await readRotations(rotated, 3)).toEqual([0, 90, 270]);
  });

  test("a drag after a release that beat its last move starts where its page is", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const tiles = rotated.locator("[data-page-id]");
    const target = await sample.locator("[data-page-id]").boundingBox();
    if (!target) throw new Error("drag endpoints are not laid out");
    await dragPageOver(page, tiles.nth(3), tiles.nth(1), 0.25);
    await expect
      .poll(() => readShownOrder(rotated))
      .toEqual([0, "gap", 90, 270]);
    await releaseBeforeMoveIsHandled(
      page,
      target.x + target.width * 0.25,
      target.y + target.height / 2,
    );
    // The release above was dispatched in the page, so Playwright still
    // holds the button down.
    await page.mouse.up();

    // dnd-kit still runs that move's onDragMove after the drop. A short drag
    // that ends on its own page must not pick up the target it resolved.
    const ids = () =>
      tiles.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-page-id")),
      );
    const before = await ids();
    const box = await tiles.first().boundingBox();
    if (!box) throw new Error("tile is not laid out");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y, { steps: 4 });
    await page.mouse.up();

    expect(await ids()).toEqual(before);
  });

  test("a page dropped back onto itself leaves the track unedited", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    const box = await rotated.locator("[data-page-id]").nth(1).boundingBox();
    if (!box) throw new Error("tile is not laid out");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (const dx of [10, 25, -25, 10]) {
      await page.mouse.move(x + dx, y, { steps: 4 });
    }
    await page.mouse.up();

    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);
    await expect(rotated).not.toContainText("edited");
    await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  });

  test("escape during a drag puts the pages back where they were", async ({
    page,
  }) => {
    await openPageEditor(page);
    const rotated = track(page, "rotated-pages.pdf");
    const sample = track(page, "sample.pdf");
    const tiles = rotated.locator("[data-page-id]");
    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);

    await tiles.nth(0).click();
    await tiles.nth(2).click();
    await dragPageOver(
      page,
      tiles.nth(0),
      sample.locator("[data-page-id]").first(),
      0.75,
    );
    await expect(sample.locator("[data-drag-gap]")).toHaveCount(1, {
      timeout: 5_000,
    });
    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await page.mouse.up();

    expect(await readRotations(rotated, 4)).toEqual([0, 90, 270, 180]);
    await expect(sample.locator("[data-page-id]")).toHaveCount(1);
    await expect(rotated).not.toContainText("edited");
  });

  test("a wrapped track losing its last row does not undo the preview", async ({
    page,
  }) => {
    const eight = await openWrappedEightPages(page, [SAMPLE_PDF]);
    const sample = track(page, "sample.pdf");
    const tiles = eight.locator("[data-page-id]");
    await expect(sample.locator("[data-page-id]")).toHaveCount(1, {
      timeout: 30_000,
    });
    const last = await tiles.nth(7).boundingBox();
    const target = await sample.locator("[data-page-id]").boundingBox();
    if (!last || !target) throw new Error("drag endpoints are not laid out");
    const lastId = await tiles.nth(7).getAttribute("data-page-id");

    // Low on the target tile, where the tracks moving up leave the pointer
    // over no drop target at all. If that cleared the target, each wiggle
    // would flip the preview between the two orders.
    const toX = target.x + target.width * 0.75;
    const toY = target.y + target.height * 0.85;
    await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
    await page.mouse.down();
    for (const step of [0.2, 0.5, 0.8, 1]) {
      await page.mouse.move(
        last.x + last.width / 2 + (toX - last.x - last.width / 2) * step,
        last.y + last.height / 2 + (toY - last.y - last.height / 2) * step,
        { steps: 8 },
      );
    }
    for (let i = 0; i < 5; i++) {
      await page.mouse.move(toX + (i % 2 === 0 ? 3 : -3), toY);
      await expect(sample.locator("[data-page-id]")).toHaveCount(2, {
        timeout: 2_000,
      });
    }
    await page.mouse.up();

    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    await expect(sample.locator(`[data-page-id="${lastId}"]`)).toHaveCount(1);
    await expect(tiles).toHaveCount(7);
  });

  test("a still release after the tracks shift under the pointer drops where the preview shows", async ({
    page,
  }) => {
    const eight = await openWrappedEightPages(page, [SAMPLE_PDF, ROTATED_PDF]);
    const sample = track(page, "sample.pdf");
    const rotated = track(page, "rotated-pages.pdf");
    const tiles = eight.locator("[data-page-id]");
    await expect(sample.locator("[data-page-id]")).toHaveCount(1, {
      timeout: 30_000,
    });
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4, {
      timeout: 30_000,
    });
    const last = await tiles.nth(7).boundingBox();
    const target = await sample.locator("[data-page-id]").boundingBox();
    if (!last || !target) throw new Error("drag endpoints are not laid out");

    // Along page 8's own row first, which leaves it where it is. Then one
    // move onto sample.pdf: the eight-page track loses its second row and the
    // tracks below slide up under the pointer, which does not move again.
    const x = last.x + last.width / 2;
    const y = last.y + last.height / 2;
    const toX = target.x + target.width * 0.75;
    const toY = target.y + target.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (const dx of [20, 60, 120, 200]) {
      await page.mouse.move(x + dx, y, { steps: 4 });
    }
    await page.mouse.move(toX, toY);
    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    await expect(tiles).toHaveCount(7);
    await expect
      .poll(async () => {
        const box = await rotated.boundingBox();
        return (
          box != null &&
          box.x <= toX &&
          toX <= box.x + box.width &&
          box.y <= toY &&
          toY <= box.y + box.height
        );
      })
      .toBe(true);
    await page.mouse.up();

    await expect(sample.locator("[data-page-id]")).toHaveCount(2);
    await expect(rotated.locator("[data-page-id]")).toHaveCount(4);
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

  test("a track released before its last move is handled lands under the pointer", async ({
    page,
  }) => {
    await page.goto("/editor", {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await uploadFiles(page, [ROTATED_PDF, SAMPLE_PDF, COMPARE_PDF]);
    await dismissTourTooltip(page);
    await switchView(page, "Page Editor");
    const compare = track(page, "compare_sample_a.pdf");
    await expect(compare.locator("[data-page-id]").first()).toBeVisible({
      timeout: 30_000,
    });
    expect(await trackOrder(page)).toEqual([
      "rotated-pages.pdf",
      "sample.pdf",
      "compare_sample_a.pdf",
    ]);

    // Hold rotated-pages.pdf low on sample.pdf until the marker shows above
    // compare_sample_a.pdf, then let go low on compare_sample_a.pdf, which
    // puts it last. Resolving against the hovered sample.pdf instead would
    // put it above compare_sample_a.pdf, and a lost release would leave it
    // first.
    const from = await page
      .locator('section[aria-label="rotated-pages.pdf"] header')
      .boundingBox();
    const middle = await track(page, "sample.pdf").boundingBox();
    const last = await compare.boundingBox();
    if (!from || !middle || !last) throw new Error("tracks are not laid out");
    const x = from.x + 140;
    const fromY = from.y + from.height / 2;
    const toY = middle.y + middle.height * 0.75;
    await page.mouse.move(x, fromY);
    await page.mouse.down();
    for (const step of [0.3, 0.7, 1]) {
      await page.mouse.move(x, fromY + (toY - fromY) * step, { steps: 8 });
    }
    const markerAboveLast = () =>
      compare.evaluate(
        (section) =>
          getComputedStyle(section.parentElement!, "::before").content,
      );
    await expect.poll(markerAboveLast).not.toBe("none");

    await releaseBeforeMoveIsHandled(page, x, last.y + last.height * 0.75);

    // The marker goes in the same render that applies the reorder.
    await expect.poll(markerAboveLast).toBe("none");
    expect(await trackOrder(page)).toEqual([
      "sample.pdf",
      "compare_sample_a.pdf",
      "rotated-pages.pdf",
    ]);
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
