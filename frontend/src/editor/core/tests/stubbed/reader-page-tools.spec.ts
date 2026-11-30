import path from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";

const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);

const PAGE_TOOLS = [
  "Search PDF",
  "Pan Mode",
  "Ruler / Measure",
  "Toggle Annotations Visibility",
];

async function openInReader(page: Page) {
  await page.goto("/");
  await page
    .locator('[data-testid="file-input"]')
    .first()
    .setInputFiles(SAMPLE_PDF);
  await expect(page.getByText(/\/\s*1/).first()).toBeVisible({
    timeout: 30_000,
  });
  await page
    .getByRole("navigation", { name: /Quick navigation/i })
    .getByRole("button", { name: /^Reader$/i })
    .click();
  await expect(page).toHaveURL(/\/reader/);
}

async function expectStillReading(page: Page) {
  await expect(page).toHaveURL(/\/reader/);
  await expect(
    page.getByRole("navigation", { name: "Reading tools" }),
  ).toBeVisible();
}

test("reading names the document and rotates from the page bar only", async ({
  page,
}) => {
  await openInReader(page);
  await expect(page.locator(".reader-document-title")).toHaveText("sample.pdf");
  await expect(
    page
      .getByRole("navigation", { name: "Reading tools" })
      .getByRole("button", { name: /Rotate/i }),
  ).toHaveCount(0);
  await expect(
    page.locator(".pdf-viewer-toolbar").getByRole("button", { name: /Rotate/ }),
  ).toHaveCount(2);
});

test("the page bar's tools work without leaving reading", async ({ page }) => {
  await openInReader(page);
  const toolbar = page.locator(".pdf-viewer-toolbar");

  for (const name of PAGE_TOOLS) {
    await toolbar.getByRole("button", { name }).click();
    await expectStillReading(page);
    await page.keyboard.press("Escape");
  }
});

test("the folded Tools menu works without leaving reading", async ({
  page,
}) => {
  await openInReader(page);
  // A side panel beside a narrow window leaves the page bar too little room,
  // so it folds its tools into the Tools menu.
  await page.setViewportSize({ width: 1030, height: 800 });
  await page
    .getByRole("navigation", { name: "Reading tools" })
    .getByRole("button", { name: "Comments" })
    .click();
  const menu = page.getByTestId("viewer-page-tools-menu");
  await expect(menu).toBeVisible();

  for (const name of ["Pan Mode", "Ruler / Measure", "Rotate Left"]) {
    await menu.click();
    await page.getByRole("menuitem", { name }).click();
    await expectStillReading(page);
    await page.keyboard.press("Escape");
  }
});
