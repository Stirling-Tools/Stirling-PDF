import fs from "node:fs";
import path from "node:path";
import {
  PDFArray,
  PDFDict,
  PDFName,
  type PDFDocument,
  type PDFHexString,
  type PDFString,
} from "@cantoo/pdf-lib";
import type { Download, Page, TestInfo } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  showViewerPanel,
  toggleViewerPanel,
} from "@editor/tests/helpers/ui-helpers";
import { fileRows } from "@editor/tests/helpers/pdf-text-editor";
import {
  LAYERS_PDF,
  LINK_TARGETS_PDF,
  LOCKED_LAYERS_PASSWORD,
  LOCKED_LAYERS_PDF,
  NAVIGATION_PDF,
  NESTED_LAYERS_PDF,
  OUTLINE_PDF,
  PAGE_COLOURS,
  PAGE_SHAPES_PDF,
  PORTFOLIO_PDF,
  expectColour,
  expectCurrentPage,
  downloadViewerPdf,
  expectNavigationPageDrawn,
  isMostlyInView,
  openInViewer,
  openLockedInViewer,
  pageNumberInput,
  viewerPage,
} from "@editor/tests/helpers/viewer";

// The side panels against real PDFs rather than stand-in data.

const RED: readonly [number, number, number] = [220, 41, 41];
const GREEN: readonly [number, number, number] = [41, 171, 61];
const BLUE: readonly [number, number, number] = [41, 69, 220];
const WHITE: readonly [number, number, number] = [255, 255, 255];
const RED_BOX = { x: 0.2, y: 0.15, width: 0.6, height: 0.2 };
const BLUE_BOX = { x: 0.2, y: 0.65, width: 0.6, height: 0.2 };
// Where NESTED_LAYERS_PDF draws its boxes, top to bottom.
const NESTED_RED_BOX = { x: 0.2, y: 0.1, width: 0.6, height: 0.15 };
const NESTED_GREEN_BOX = { x: 0.2, y: 0.43, width: 0.6, height: 0.14 };
const NESTED_BLUE_BOX = { x: 0.2, y: 0.75, width: 0.6, height: 0.14 };
const TOP = { x: 0.1, y: 0.1, width: 0.8, height: 0.3 };
const RIGHT = { x: 0.6, y: 0.1, width: 0.3, height: 0.8 };
const NOTES_TXT = "Attached notes for the viewer spec.\n";
const DATA_CSV = "name,value\nalpha,1\nbeta,2\n";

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

/** The text of a finished download. */
async function downloadedText(
  download: Download,
  testInfo: TestInfo,
): Promise<string> {
  const saved = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(saved);
  return fs.readFileSync(saved, "utf8");
}

const bookmarkTitles = (page: Page) => page.locator(".bookmark-item__title");
const attachmentNames = (page: Page) => page.locator(".attachment-item__title");
const layerRow = (page: Page, name: string) =>
  page.locator(".layer-item", { hasText: name });
const layerCheckbox = (page: Page, name: string) =>
  page.getByRole("checkbox", { name, exact: true });

/** A Pages panel entry, which reads "Page N thumbnail" and its caption. */
const thumbnailButton = (page: Page, pageNumber: number) =>
  page.getByRole("button", {
    name: new RegExp(`^Page ${pageNumber} thumbnail`),
  });
const thumbnailImage = (page: Page, pageNumber: number) =>
  page.getByRole("img", { name: `Page ${pageNumber} thumbnail` });

/** Shows a document from the file list in the viewer. */
async function viewDocument(page: Page, name: string): Promise<void> {
  const row = fileRows(page, name).first();
  const open = row.getByRole("button", { name: "Open in viewer" });
  const close = row.getByRole("button", { name: "Close viewer" });
  // An upload may or may not land in the viewer, and may switch view late.
  await expect(async () => {
    if ((await close.count()) === 0) {
      await row.hover();
      await open.click({ timeout: 2_000 });
    }
    await expect(close).toBeAttached({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(viewerPage(page, 0)).toBeVisible({ timeout: 30_000 });
}

/** Adds a second document through the file list and shows it in the viewer. */
async function viewAnotherDocument(page: Page, file: string): Promise<void> {
  await page.getByTestId("file-input").first().setInputFiles(file);
  // An upload ends by switching the view itself, so wait for that first.
  await expect(page.locator(".file-sidebar-scroll")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 30_000 },
  );
  await viewDocument(page, path.basename(file));
}

test.describe("Viewer side panels", () => {
  test.describe.configure({ timeout: 120_000 });

  test.describe("Pages panel", () => {
    test("draws each page and jumps to the one clicked", async ({ page }) => {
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

    test("marks the page being read, however the reader got there", async ({
      page,
    }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Pages");
      await expect(thumbnailButton(page, 1)).toHaveAttribute(
        "aria-current",
        "page",
      );

      await page.getByRole("img", { name: "Page 4 thumbnail" }).click();
      await expectCurrentPage(page, 4);
      await expect(thumbnailButton(page, 4)).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(thumbnailButton(page, 1)).not.toHaveAttribute(
        "aria-current",
        "page",
      );

      await pageNumberInput(page).fill("2");
      await pageNumberInput(page).press("Enter");
      await expectCurrentPage(page, 2);
      await expect(thumbnailButton(page, 2)).toHaveAttribute(
        "aria-current",
        "page",
      );

      await viewerPage(page, 1).hover();
      await expect(async () => {
        await page.mouse.wheel(0, 800);
        await expect(pageNumberInput(page)).toHaveValue("6", {
          timeout: 1_000,
        });
      }).toPass({ timeout: 30_000 });
      await expect(thumbnailButton(page, 6)).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(thumbnailButton(page, 2)).not.toHaveAttribute(
        "aria-current",
        "page",
      );
    });

    test("moves to a page from the keyboard", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Pages");

      await thumbnailButton(page, 3).focus();
      await page.keyboard.press("Enter");
      await expectCurrentPage(page, 3);
      await expectNavigationPageDrawn(page, 2);

      await thumbnailButton(page, 5).focus();
      await page.keyboard.press(" ");
      await expectCurrentPage(page, 5);
      await expectNavigationPageDrawn(page, 4);
    });

    test("draws the pages again after it is closed and reopened", async ({
      page,
    }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Pages");
      const first = page.getByRole("img", { name: "Page 1 thumbnail" });
      await expectColour(page, first, PAGE_COLOURS[0]);

      await page
        .getByRole("button", { name: "Close thumbnails sidebar" })
        .click();
      await expect(first).toBeHidden();
      await toggleViewerPanel(page, "Pages");
      await expectColour(page, first, PAGE_COLOURS[0]);
      const third = page.getByRole("img", { name: "Page 3 thumbnail" });
      await third.scrollIntoViewIfNeeded();
      await expectColour(page, third, PAGE_COLOURS[2]);
    });
  });

  test.describe("Pages panel thumbnails", () => {
    test("draws landscape, rotated and form-filled pages as they are", async ({
      page,
    }) => {
      await openInViewer(page, PAGE_SHAPES_PDF);
      await toggleViewerPanel(page, "Pages");
      // The quarter turn is clockwise, so the page's top lands on the right.
      const shapes = [
        { wide: false, part: TOP },
        { wide: true, part: TOP },
        { wide: true, part: RIGHT },
        { wide: false, part: TOP },
      ];
      for (const [index, { wide, part }] of shapes.entries()) {
        const thumb = thumbnailImage(page, index + 1);
        await thumb.scrollIntoViewIfNeeded();
        await expectColour(page, thumb, PAGE_COLOURS[index], part);
        const box = await thumb.boundingBox();
        expect(box!.width > box!.height, `page ${index + 1} is wide`).toBe(
          wide,
        );
      }
    });

    test("redraws for another open document", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Pages");
      const first = thumbnailImage(page, 1);
      await expectColour(page, first, WHITE, BLUE_BOX);

      await viewAnotherDocument(page, LAYERS_PDF);
      await showViewerPanel(page, "Pages");
      await expectColour(page, first, BLUE, BLUE_BOX);

      await viewDocument(page, "viewer-navigation-sample.pdf");
      await showViewerPanel(page, "Pages");
      await expectColour(page, first, WHITE, BLUE_BOX);
    });

    test("can be closed from its header", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Pages");
      await expect(thumbnailImage(page, 1)).toBeVisible();
      await page
        .getByRole("button", { name: "Close thumbnails sidebar" })
        .click();
      await expect(thumbnailImage(page, 1)).toBeHidden();
    });
  });

  test.describe("Bookmarks panel", () => {
    test("lists the outline and jumps to its pages", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Bookmarks");

      const titles = bookmarkTitles(page);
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
      await expect(titles).toHaveText([
        "Chapter 1",
        "Chapter 2",
        "Section 2.1",
      ]);
    });

    test("collapses and expands every chapter at once", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Bookmarks");
      const titles = bookmarkTitles(page);
      await expect(titles).toHaveCount(5);

      await page
        .getByRole("button", { name: "Collapse all bookmarks" })
        .click();
      await expect(titles).toHaveText(["Chapter 1", "Chapter 2"]);

      await page.getByRole("button", { name: "Expand all bookmarks" }).click();
      await expect(titles).toHaveText([
        "Chapter 1",
        "Section 1.1",
        "Section 1.2",
        "Chapter 2",
        "Section 2.1",
      ]);
    });

    test("search keeps a match's chapter and says when nothing matches", async ({
      page,
    }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Bookmarks");
      const titles = bookmarkTitles(page);
      const search = page.getByPlaceholder("Search bookmarks");
      await expect(titles).toHaveCount(5);

      await search.fill("1.2");
      await expect(titles).toHaveText(["Chapter 1", "Section 1.2"]);

      await search.fill("chapter 2");
      await expect(titles).toHaveText(["Chapter 2", "Section 2.1"]);

      await search.fill("appendix");
      await expect(titles).toHaveCount(0);
      await expect(
        page.getByText("No bookmarks match your search"),
      ).toBeVisible();

      await search.fill("");
      await expect(titles).toHaveCount(5);
    });

    test("opens a bookmark from the keyboard", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Bookmarks");

      await page.getByRole("button", { name: /Section 2\.1/ }).focus();
      await page.keyboard.press("Enter");
      await expectCurrentPage(page, 6);
      await expectNavigationPageDrawn(page, 5);
    });

    test("adds a bookmark at the current page and keeps the others", async ({
      page,
    }) => {
      let sent: unknown;
      await page.route(
        "**/api/v1/general/edit-table-of-contents",
        async (route) => {
          const body = route.request().postDataBuffer()!.toString("latin1");
          sent = JSON.parse(
            /name="bookmarkData"\r\n\r\n([^\r]*)/.exec(body)![1],
          );
          // Stands in for the server's output: any PDF with an outline of its own.
          await route.fulfill({
            contentType: "application/pdf",
            body: fs.readFileSync(OUTLINE_PDF),
          });
        },
      );
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Bookmarks");
      await page.getByRole("button", { name: /Section 1\.2/ }).click();
      await expectCurrentPage(page, 3);

      await page.getByRole("button", { name: "Add bookmark" }).click();
      const form = page.getByTestId("bookmark-add-form");
      await expect(form.getByLabel("Page")).toHaveValue("3");
      const save = form.getByRole("button", { name: "Save" });
      await expect(save).toBeDisabled();
      await form.getByLabel("Bookmark title").fill("Summary");
      await save.click();
      await expect(form).toBeHidden({ timeout: 15_000 });

      const leaf = (title: string, pageNumber: number) => ({
        title,
        pageNumber,
        children: [],
      });
      expect(sent).toEqual([
        {
          title: "Chapter 1",
          pageNumber: 1,
          children: [leaf("Section 1.1", 2), leaf("Section 1.2", 3)],
        },
        {
          title: "Chapter 2",
          pageNumber: 4,
          children: [leaf("Section 2.1", 6)],
        },
        leaf("Summary", 3),
      ]);
    });

    test("lists the saved document's bookmarks after adding one", async ({
      page,
    }) => {
      test.fail(
        true,
        "After the save swaps in the new file, the panel keeps listing the old file's bookmarks.",
      );
      await page.route(
        "**/api/v1/general/edit-table-of-contents",
        async (route) => {
          await route.fulfill({
            contentType: "application/pdf",
            body: fs.readFileSync(OUTLINE_PDF),
          });
        },
      );
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Bookmarks");
      await page.getByRole("button", { name: "Add bookmark" }).click();
      await page.getByLabel("Bookmark title").fill("Summary");
      await page.getByRole("button", { name: "Save" }).click();

      await expect(page.locator("[data-page-index]")).toHaveCount(4, {
        timeout: 15_000,
      });
      await expect(bookmarkTitles(page)).toHaveText(
        ["Action bookmark", "Untitled", "Named bookmark", "Website"],
        { timeout: 15_000 },
      );
    });

    test("can be closed from its header", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Bookmarks");
      await expect(bookmarkTitles(page)).toHaveCount(5);
      await page
        .getByRole("button", { name: "Close bookmarks sidebar" })
        .click();
      await expect(bookmarkTitles(page)).toHaveCount(0);
    });

    test("refuses a script link and does not follow a link into another file", async ({
      page,
      context,
    }) => {
      await openInViewer(page, LINK_TARGETS_PDF);
      await toggleViewerPanel(page, "Bookmarks");
      await expect(bookmarkTitles(page)).toHaveText([
        "Other file",
        "Script link",
      ]);

      const blocked = page.waitForEvent("console", (message) =>
        message.text().includes("Blocked unsafe URL"),
      );
      await page.getByText("Script link", { exact: true }).click();
      await blocked;
      expect(context.pages()).toHaveLength(1);
      await expectCurrentPage(page, 1);

      await expect(
        page.getByRole("button", { name: /Other file/ }),
      ).toHaveCount(0);
      await page.getByText("Other file", { exact: true }).click();
      await expectCurrentPage(page, 1);
      expect(context.pages()).toHaveLength(1);
    });

    test("follows actions, named destinations and links", async ({
      page,
      context,
    }) => {
      await context.route("https://example.com/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "<p>Linked page</p>" }),
      );
      await openInViewer(page, OUTLINE_PDF);
      await toggleViewerPanel(page, "Bookmarks");

      await expect(bookmarkTitles(page)).toHaveText([
        "Action bookmark",
        "Untitled",
        "Named bookmark",
        "Website",
      ]);

      await page.getByRole("button", { name: /Action bookmark/ }).click();
      await expectCurrentPage(page, 3);
      await expectNavigationPageDrawn(page, 2);

      await page.getByRole("button", { name: /Untitled/ }).click();
      await expectCurrentPage(page, 2);
      await expectNavigationPageDrawn(page, 1);

      await page.getByRole("button", { name: /Named bookmark/ }).click();
      await expectCurrentPage(page, 4);
      await expectNavigationPageDrawn(page, 3);

      const opening = page.waitForEvent("popup");
      await page.getByText("Website", { exact: true }).click();
      const linked = await opening;
      await linked.waitForURL("https://example.com/viewer-spec");
      await expectCurrentPage(page, 4);
    });
  });

  test("Bookmarks panel links to the Bookmark Editor", async ({ page }) => {
    await openInViewer(page, NAVIGATION_PDF);
    await toggleViewerPanel(page, "Bookmarks");
    await page
      .getByRole("button", {
        name: "Need to reorder or nest? Open the Bookmark Editor",
      })
      .click();
    await expect(page).toHaveURL(/\/edit-table-of-contents$/);
  });

  test("Bookmarks panel in Reader lists the outline but offers no editor", async ({
    page,
  }) => {
    await openInViewer(page, NAVIGATION_PDF);
    await page.getByRole("button", { name: "Reader", exact: true }).click();
    await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
    await expect(bookmarkTitles(page)).toHaveCount(5);

    await page.getByRole("button", { name: /Section 2\.1/ }).click();
    await expectCurrentPage(page, 6);
    await expect(
      page.getByRole("button", { name: /Open the Bookmark Editor/ }),
    ).toHaveCount(0);
  });

  test("Bookmarks panel opens a web-link bookmark from the keyboard", async ({
    page,
    context,
  }) => {
    test.fail(
      true,
      "Only a bookmark with a page is a button, so a web-link bookmark cannot be reached from the keyboard.",
    );
    await context.route("https://example.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>Linked page</p>" }),
    );
    await openInViewer(page, OUTLINE_PDF);
    await toggleViewerPanel(page, "Bookmarks");

    const opening = page.waitForEvent("popup");
    await page.getByRole("button", { name: /Website/ }).focus();
    await page.keyboard.press("Enter");
    await (await opening).waitForURL("https://example.com/viewer-spec");
  });

  test.describe("Attachments panel", () => {
    test("lists embedded files and downloads their bytes", async ({
      page,
    }, testInfo) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Attachments");

      await expect(attachmentNames(page)).toHaveText(
        ["data.csv", "notes.txt"],
        { timeout: 15_000 },
      );
      await expect(page.locator(".attachment-item__meta")).toHaveText([
        `${DATA_CSV.length} B • A small table`,
        `${NOTES_TXT.length} B • Plain text notes`,
      ]);

      const row = page.locator(".attachment-item", { hasText: "notes.txt" });
      const downloading = page.waitForEvent("download");
      await row.getByRole("button", { name: "Download attachment" }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe("notes.txt");
      expect(await downloadedText(download, testInfo)).toBe(NOTES_TXT);
    });

    test("downloads a file from its row, by mouse or keyboard", async ({
      page,
    }, testInfo) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Attachments");
      await expect(attachmentNames(page)).toHaveCount(2, { timeout: 15_000 });

      let downloading = page.waitForEvent("download");
      await attachmentNames(page).filter({ hasText: "data.csv" }).click();
      let download = await downloading;
      expect(download.suggestedFilename()).toBe("data.csv");
      expect(await downloadedText(download, testInfo)).toBe(DATA_CSV);

      downloading = page.waitForEvent("download");
      await page.getByRole("button", { name: /^notes\.txt/ }).focus();
      await page.keyboard.press("Enter");
      download = await downloading;
      expect(download.suggestedFilename()).toBe("notes.txt");
    });

    test("can be closed from its header", async ({ page }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Attachments");
      await expect(attachmentNames(page)).toHaveCount(2, { timeout: 15_000 });
      await page
        .getByRole("button", { name: "Close attachments sidebar" })
        .click();
      await expect(attachmentNames(page)).toHaveCount(0);
    });

    test("without attachments, offers the Add Attachments tool", async ({
      page,
    }) => {
      await openInViewer(page, OUTLINE_PDF);
      await toggleViewerPanel(page, "Attachments");
      await page.getByRole("button", { name: "Add attachment" }).click();
      await expect(page).toHaveURL(/\/add-attachments$/);
      await expect(
        page.getByRole("button", { name: "Close attachments sidebar" }),
      ).toBeHidden();
    });

    test("search narrows the list and says when nothing matches", async ({
      page,
    }) => {
      await openInViewer(page, NAVIGATION_PDF);
      await toggleViewerPanel(page, "Attachments");
      await expect(attachmentNames(page)).toHaveCount(2, { timeout: 15_000 });
      const search = page.getByPlaceholder("Search attachments");

      await search.fill("CSV");
      await expect(attachmentNames(page)).toHaveText(["data.csv"]);

      await search.fill("invoice");
      await expect(attachmentNames(page)).toHaveCount(0);
      await expect(
        page.getByText("No attachments match your search"),
      ).toBeVisible();

      await search.fill("");
      await expect(attachmentNames(page)).toHaveCount(2);
    });

    test("a portfolio lists its files, shows one, downloads one and imports one", async ({
      page,
    }, testInfo) => {
      await openInViewer(page, PORTFOLIO_PDF);
      // A portfolio opens its file list without being asked.
      await expect(page.getByText("Portfolio", { exact: true })).toBeVisible({
        timeout: 15_000,
      });
      await expect(attachmentNames(page)).toHaveText(
        ["archive.zip", "cover-letter.pdf"],
        { timeout: 15_000 },
      );

      const letter = page.getByRole("button", { name: /^cover-letter\.pdf/ });
      await letter.click();
      await expectColour(page, viewerPage(page, 0), PAGE_COLOURS[2]);
      await expect(letter).toHaveAttribute("aria-current", "true");
      // Showing a member keeps the portfolio's list open.
      await expect(attachmentNames(page)).toHaveCount(2);

      // Opened in place, clear of the panel; its bytes are not a real zip.
      await page.getByRole("button", { name: /^archive\.zip/ }).click();
      await expect(
        page.getByText("This file could not be opened"),
      ).toBeVisible();
      const viewer = await page.locator(".nonpdf-view").first().boundingBox();
      const panel = await page.locator(".sidebar-base").boundingBox();
      expect(viewer!.x + viewer!.width).toBeLessThanOrEqual(panel!.x);

      const downloading = page.waitForEvent("download");
      await page
        .locator(".attachment-item", { hasText: "archive.zip" })
        .getByRole("button", { name: "Download attachment" })
        .click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe("archive.zip");
      expect(await downloadedText(download, testInfo)).toBe(
        "not really a zip, only its bytes matter",
      );

      await page
        .locator(".attachment-item", { hasText: "cover-letter.pdf" })
        .getByRole("button", { name: "Import into Stirling" })
        .click();
      await expect(fileRows(page, "cover-letter.pdf")).toHaveCount(1, {
        timeout: 15_000,
      });
    });

    test("a portfolio counts and searches its files, and adds one through its tool", async ({
      page,
    }) => {
      await openInViewer(page, PORTFOLIO_PDF);
      await expect(page.getByText("2 files in this portfolio")).toBeVisible({
        timeout: 15_000,
      });

      const search = page.getByPlaceholder("Search files");
      await search.fill("zip");
      await expect(attachmentNames(page)).toHaveText(["archive.zip"]);
      await search.fill("spreadsheet");
      await expect(
        page.getByText("No attachments match your search"),
      ).toBeVisible();
      await search.fill("");
      await expect(attachmentNames(page)).toHaveCount(2);

      await page.getByRole("button", { name: "Add file", exact: true }).click();
      await expect(page).toHaveURL(/\/add-attachments$/);
    });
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

  test("Panels follow the viewer to another open document", async ({
    page,
  }) => {
    await openInViewer(page, NAVIGATION_PDF);
    await showViewerPanel(page, "Bookmarks");
    await expect(bookmarkTitles(page)).toHaveCount(5);

    await viewAnotherDocument(page, OUTLINE_PDF);
    await expect(bookmarkTitles(page)).toHaveText([
      "Action bookmark",
      "Untitled",
      "Named bookmark",
      "Website",
    ]);
    await showViewerPanel(page, "Pages");
    await expect(page.getByRole("img", { name: /thumbnail$/ })).toHaveCount(4);
    await showViewerPanel(page, "Attachments");
    await expect(page.getByText("No attachments in this document")).toBeVisible(
      { timeout: 15_000 },
    );

    await viewDocument(page, "viewer-navigation-sample.pdf");
    await expect(attachmentNames(page)).toHaveText(["data.csv", "notes.txt"], {
      timeout: 15_000,
    });
    await showViewerPanel(page, "Pages");
    await expect(page.getByRole("img", { name: /thumbnail$/ })).toHaveCount(6);
    await showViewerPanel(page, "Bookmarks");
    await expect(bookmarkTitles(page)).toHaveCount(5);
  });

  test.describe("Layers panel", () => {
    test("its toggle shows only for a document with layers", async ({
      page,
    }) => {
      // Start with layers so a detection that never finishes can't pass.
      await openInViewer(page, LAYERS_PDF);
      await expect(page.getByTestId("viewer-toggle-layers")).toBeVisible();
      await viewAnotherDocument(page, NAVIGATION_PDF);
      await expectNavigationPageDrawn(page, 0);
      await expect(page.getByTestId("viewer-toggle-layers")).toHaveCount(0);
    });

    test("hides and shows a layer's content on the page", async ({
      page,
    }, testInfo) => {
      await openInViewer(page, LAYERS_PDF);
      const firstPage = viewerPage(page, 0);
      await expectColour(page, firstPage, RED, RED_BOX);
      await expectColour(page, firstPage, BLUE, BLUE_BOX);

      await toggleViewerPanel(page, "Layers");
      await expect(layerCheckbox(page, "Red box")).toBeChecked();
      await expect(layerCheckbox(page, "Blue box")).toBeChecked();

      await layerCheckbox(page, "Red box").click();
      await expectColour(page, viewerPage(page, 0), WHITE, RED_BOX);
      await expectColour(page, viewerPage(page, 0), BLUE, BLUE_BOX);
      await expect(layerCheckbox(page, "Red box")).not.toBeChecked();
      expect(hiddenLayerNames(await downloadViewerPdf(page, testInfo))).toEqual(
        ["Red box"],
      );

      // A click anywhere on the row toggles its layer too.
      await layerRow(page, "Red box").getByText("Red box").click();
      await expectColour(page, viewerPage(page, 0), RED, RED_BOX);
      await expect(layerCheckbox(page, "Red box")).toBeChecked();
    });

    test("shows a group of layers and a layer hidden by default", async ({
      page,
    }) => {
      await openInViewer(page, NESTED_LAYERS_PDF);
      const firstPage = viewerPage(page, 0);
      await expectColour(page, firstPage, RED, NESTED_RED_BOX);
      await expectColour(page, firstPage, WHITE, NESTED_GREEN_BOX);
      await expectColour(page, firstPage, BLUE, NESTED_BLUE_BOX);

      await toggleViewerPanel(page, "Layers");
      const group = page.getByRole("button", { name: "Shapes" });
      await expect(group).toBeVisible();
      await expect(layerRow(page, "Shapes").getByRole("checkbox")).toHaveCount(
        0,
      );
      await expect(layerCheckbox(page, "Red box")).toBeChecked();
      await expect(layerCheckbox(page, "Blue box")).toBeChecked();
      await expect(layerCheckbox(page, "Green box")).not.toBeChecked();

      await group.click();
      await expect(layerCheckbox(page, "Red box")).toHaveCount(0);
      await expect(layerCheckbox(page, "Green box")).toBeVisible();
      await group.press("Enter");
      await expect(layerCheckbox(page, "Red box")).toBeVisible();
    });

    test("shows and hides every layer at once", async ({ page }) => {
      await openInViewer(page, NESTED_LAYERS_PDF);
      await toggleViewerPanel(page, "Layers");
      const showAll = page.getByRole("button", { name: "Show all layers" });
      const hideAll = page.getByRole("button", { name: "Hide all layers" });

      await showAll.click();
      for (const name of ["Red box", "Green box", "Blue box"]) {
        await expect(layerCheckbox(page, name)).toBeChecked();
      }
      await expectColour(page, viewerPage(page, 0), GREEN, NESTED_GREEN_BOX);
      await expect(showAll).toBeDisabled();

      await expect(hideAll).toBeEnabled();
      await hideAll.click();
      for (const name of ["Red box", "Green box", "Blue box"]) {
        await expect(layerCheckbox(page, name)).not.toBeChecked();
      }
      for (const box of [NESTED_RED_BOX, NESTED_GREEN_BOX, NESTED_BLUE_BOX]) {
        await expectColour(page, viewerPage(page, 0), WHITE, box);
      }
      await expect(hideAll).toBeDisabled();
    });

    test("hiding a layer redraws its thumbnail", async ({ page }) => {
      await openInViewer(page, LAYERS_PDF);
      await toggleViewerPanel(page, "Pages");
      await expectColour(page, thumbnailImage(page, 1), BLUE, BLUE_BOX);

      await toggleViewerPanel(page, "Layers");
      await layerCheckbox(page, "Blue box").click();
      await expectColour(page, viewerPage(page, 0), WHITE, BLUE_BOX);
      await showViewerPanel(page, "Pages");
      await expectColour(page, thumbnailImage(page, 1), WHITE, BLUE_BOX);
    });

    test("can be closed from its header", async ({ page }) => {
      await openInViewer(page, LAYERS_PDF);
      await toggleViewerPanel(page, "Layers");
      const close = page.getByRole("button", { name: "Close layers sidebar" });
      await close.click();
      await expect(close).toBeHidden();
      await expect(page.locator(".layer-item")).toHaveCount(0);
    });

    test("is read-only for a password-protected document", async ({ page }) => {
      test.fail(
        true,
        "The layer list is read without the document's password, so a password-protected document never offers the Layers panel.",
      );
      await openLockedInViewer(page, LOCKED_LAYERS_PDF, LOCKED_LAYERS_PASSWORD);
      await expectColour(page, viewerPage(page, 0), RED, RED_BOX);

      await expect(page.getByTestId("viewer-toggle-layers")).toBeVisible({
        timeout: 15_000,
      });
      await toggleViewerPanel(page, "Layers");
      await expect(layerCheckbox(page, "Red box")).toBeChecked();
      await expect(layerCheckbox(page, "Red box")).toBeDisabled();
      await expect(layerCheckbox(page, "Blue box")).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "Hide all layers" }),
      ).toBeDisabled();

      await layerRow(page, "Red box").getByText("Red box").click();
      await expect(layerCheckbox(page, "Red box")).toBeChecked();
      await expectColour(page, viewerPage(page, 0), RED, RED_BOX);
    });
  });
});
