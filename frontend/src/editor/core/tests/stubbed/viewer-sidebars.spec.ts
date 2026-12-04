import fs from "node:fs";
import {
  PDFArray,
  PDFDict,
  PDFName,
  type PDFDocument,
  type PDFHexString,
  type PDFString,
} from "@cantoo/pdf-lib";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { toggleViewerPanel } from "@editor/tests/helpers/ui-helpers";
import {
  LAYERS_PDF,
  NAVIGATION_PDF,
  PAGE_COLOURS,
  expectColour,
  expectCurrentPage,
  downloadViewerPdf,
  expectNavigationPageDrawn,
  isMostlyInView,
  openInViewer,
  viewerPage,
} from "@editor/tests/helpers/viewer";

/**
 * What the viewer's side panels show for a real document and where their
 * items take the user. Every panel is read from the document itself, so
 * these hold the panels to the PDF rather than to stand-in data.
 */

const RED: readonly [number, number, number] = [220, 41, 41];
const BLUE: readonly [number, number, number] = [41, 69, 220];
const WHITE: readonly [number, number, number] = [255, 255, 255];
const RED_BOX = { x: 0.2, y: 0.15, width: 0.6, height: 0.2 };
const BLUE_BOX = { x: 0.2, y: 0.65, width: 0.6, height: 0.2 };

/** Names of the layers a saved PDF hides by default. */
function hiddenLayerNames(doc: PDFDocument): string[] {
  const properties = doc.catalog.lookup(PDFName.of("OCProperties"), PDFDict);
  const off = properties
    .lookup(PDFName.of("D"), PDFDict)
    .lookupMaybe(PDFName.of("OFF"), PDFArray);
  return (off?.asArray() ?? []).map((ref) =>
    (
      doc.context.lookup(ref, PDFDict).lookup(PDFName.of("Name")) as
        | PDFString
        | PDFHexString
    ).decodeText(),
  );
}

test.describe("Viewer side panels", () => {
  test.describe.configure({ timeout: 120_000 });

  test("Pages panel draws each page and jumps to the one clicked", async ({
    page,
  }) => {
    await openInViewer(page, NAVIGATION_PDF);
    await expectNavigationPageDrawn(page, 0);

    await toggleViewerPanel(page, "Pages");
    for (let index = 0; index < PAGE_COLOURS.length; index += 1) {
      const thumbnail = page.getByRole("img", {
        name: `Page ${index + 1} thumbnail`,
      });
      await thumbnail.scrollIntoViewIfNeeded();
      await expectColour(page, thumbnail, PAGE_COLOURS[index]);
    }

    await page.getByRole("img", { name: "Page 5 thumbnail" }).click();
    await expectCurrentPage(page, 5);
    await expect.poll(() => isMostlyInView(viewerPage(page, 4))).toBe(true);
    await expectNavigationPageDrawn(page, 4);
  });

  test("Pages panel marks the page being read", async ({ page }) => {
    await openInViewer(page, NAVIGATION_PDF);
    await toggleViewerPanel(page, "Pages");
    const thumbnail = (pageNumber: number) =>
      page.getByRole("button", {
        name: new RegExp(`^Page ${pageNumber} thumbnail`),
      });
    await expect(thumbnail(1)).toHaveAttribute("aria-current", "page");

    await page.getByRole("img", { name: "Page 4 thumbnail" }).click();
    await expectCurrentPage(page, 4);
    // The panel reads the current page only when something else re-renders it,
    // so its mark stays on the page it opened on.
    test.fail();
    await expect(thumbnail(4)).toHaveAttribute("aria-current", "page");
    await expect(thumbnail(1)).not.toHaveAttribute("aria-current", "page");
  });

  test("Bookmarks panel lists the outline and jumps to its pages", async ({
    page,
  }) => {
    await openInViewer(page, NAVIGATION_PDF);
    await toggleViewerPanel(page, "Bookmarks");

    const titles = page.locator(".bookmark-item__title");
    await expect(titles).toHaveText([
      "Chapter 1",
      "Section 1.1",
      "Section 1.2",
      "Chapter 2",
      "Section 2.1",
    ]);
    await expect(page.locator(".bookmark-item__page")).toHaveText([
      "Page 1",
      "Page 2",
      "Page 3",
      "Page 4",
      "Page 6",
    ]);

    await page.getByRole("button", { name: /Section 2\.1/ }).click();
    await expectCurrentPage(page, 6);
    await expect.poll(() => isMostlyInView(viewerPage(page, 5))).toBe(true);
    await expectNavigationPageDrawn(page, 5);

    await page.getByRole("button", { name: /Section 1\.2/ }).click();
    await expectCurrentPage(page, 3);
    await expectNavigationPageDrawn(page, 2);

    // Collapsing a chapter hides its sections and leaves the other chapter alone.
    await page
      .locator(".bookmark-item", { hasText: "Chapter 1" })
      .getByRole("button", { name: "Collapse" })
      .click();
    await expect(titles).toHaveText(["Chapter 1", "Chapter 2", "Section 2.1"]);
  });

  test("Attachments panel lists embedded files and downloads their bytes", async ({
    page,
  }, testInfo) => {
    await openInViewer(page, NAVIGATION_PDF);
    await toggleViewerPanel(page, "Attachments");

    const names = page.locator(".attachment-item__title");
    await expect(names).toHaveText(["data.csv", "notes.txt"], {
      timeout: 15_000,
    });

    const row = page.locator(".attachment-item", { hasText: "notes.txt" });
    const downloading = page.waitForEvent("download");
    await row.getByRole("button", { name: "Download attachment" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("notes.txt");
    const saved = testInfo.outputPath("notes.txt");
    await download.saveAs(saved);
    expect(fs.readFileSync(saved, "utf8")).toBe(
      "Attached notes for the viewer spec.\n",
    );
  });

  test("Panels say so when the document has no outline or attachments", async ({
    page,
  }) => {
    await openInViewer(page, LAYERS_PDF);

    await toggleViewerPanel(page, "Bookmarks");
    await expect(page.getByText("No bookmarks in this document")).toBeVisible({
      timeout: 15_000,
    });

    await toggleViewerPanel(page, "Attachments");
    await expect(page.getByText("No attachments in this document")).toBeVisible(
      { timeout: 15_000 },
    );
  });

  test("Layers toggle shows only for a document with layers", async ({
    page,
  }) => {
    await openInViewer(page, NAVIGATION_PDF);
    await expectNavigationPageDrawn(page, 0);
    await expect(page.getByTestId("viewer-toggle-layers")).toHaveCount(0);
  });

  test("Layers panel hides and shows a layer's content on the page", async ({
    page,
  }, testInfo) => {
    await openInViewer(page, LAYERS_PDF);
    const firstPage = viewerPage(page, 0);
    await expectColour(page, firstPage, RED, RED_BOX);
    await expectColour(page, firstPage, BLUE, BLUE_BOX);

    await toggleViewerPanel(page, "Layers");
    const redLayer = page.locator(".layer-item", { hasText: "Red box" });
    const blueLayer = page.locator(".layer-item", { hasText: "Blue box" });
    await expect(redLayer.getByRole("checkbox")).toBeChecked();
    await expect(blueLayer.getByRole("checkbox")).toBeChecked();

    await redLayer.getByRole("checkbox").click();
    await expectColour(page, viewerPage(page, 0), WHITE, RED_BOX);
    await expectColour(page, viewerPage(page, 0), BLUE, BLUE_BOX);
    await expect(
      page.locator(".layer-item", { hasText: "Red box" }).getByRole("checkbox"),
    ).not.toBeChecked();
    expect(hiddenLayerNames(await downloadViewerPdf(page, testInfo))).toEqual([
      "Red box",
    ]);

    await page
      .locator(".layer-item", { hasText: "Red box" })
      .getByRole("checkbox")
      .click();
    await expectColour(page, viewerPage(page, 0), RED, RED_BOX);
  });
});
