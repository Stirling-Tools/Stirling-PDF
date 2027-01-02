import path from "path";
import { test, expect } from "@editor/tests/helpers/stub-test-base";

test.use({ autoGoto: false });

const LINK_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/link-annotations-sample.pdf",
);
const LINKS_PER_PAGE = 4;

async function loadViewer(page: import("@playwright/test").Page) {
  await page.goto("/editor");
  await page
    .locator('[data-testid="file-input"], [data-testid="landing-file-input"]')
    .first()
    .setInputFiles(LINK_PDF);
  const firstPage = page.locator('[data-page-index="0"]').first();
  await expect(firstPage).toBeVisible({ timeout: 30_000 });
  await expect(firstPage.locator(".pdf-selection-layer")).toBeAttached({
    timeout: 15_000,
  });
  return firstPage;
}

test("link annotations render as overlays with no annotation-layer hit boxes", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const firstPage = await loadViewer(page);

  await expect(firstPage.locator(".pdf-link-overlay")).toHaveCount(
    LINKS_PER_PAGE,
    { timeout: 15_000 },
  );

  await expect(firstPage.locator("svg")).toHaveCount(LINKS_PER_PAGE);
  await expect(firstPage.locator("svg rect:not([stroke])")).toHaveCount(0);
});

test("hovering a link overlay still opens the link toolbar", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const firstPage = await loadViewer(page);

  const overlay = firstPage
    .locator('.pdf-link-overlay[href^="https:"]')
    .first();
  await expect(overlay).toBeAttached({ timeout: 15_000 });
  await overlay.hover();

  const toolbar = page.locator(".pdf-link-toolbar").first();
  await expect(toolbar).toBeVisible({ timeout: 5_000 });
  await expect(toolbar.locator(".pdf-link-toolbar-btn--delete")).toBeVisible();
  await expect(toolbar.locator(".pdf-link-toolbar-btn--go")).toBeVisible();
  const href = await overlay.getAttribute("href");
  if (!href) throw new Error("Fixture has no external link");
  await context.route(href, (route) =>
    route.fulfill({ body: "Link destination" }),
  );
  const popup = page.waitForEvent("popup");
  await overlay.click();
  await expect(await popup).toHaveURL(href);
});

test("annotation editing selects a link instead of navigating", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const popups: string[] = [];
  page.on("popup", (popup) => popups.push(popup.url()));

  await page.goto("/annotate");
  await page
    .locator('[data-testid="file-input"], [data-testid="landing-file-input"]')
    .first()
    .setInputFiles(LINK_PDF);
  const firstPage = page.locator('[data-page-index="0"]').first();
  await expect(firstPage).toBeVisible({ timeout: 30_000 });

  const overlay = firstPage.locator(".pdf-link-overlay").first();
  await expect(overlay).toBeAttached({ timeout: 15_000 });
  await overlay.click();

  await expect(
    page.locator("[data-annotation-selection-menu]").first(),
  ).toBeVisible({ timeout: 10_000 });
  expect(popups).toHaveLength(0);
});
