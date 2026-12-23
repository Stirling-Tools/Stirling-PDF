import path from "path";
import type { BrowserContext, Page } from "@playwright/test";
import { test as base, expect } from "@editor/tests/helpers/stub-test-base";
import {
  bypassOnboarding,
  fulfillUnstubbedApis,
  mockAppApis,
  seedCookieConsent,
} from "@editor/tests/helpers/api-stubs";
import { fileRows, viewFileRow } from "@editor/tests/helpers/pdf-text-editor";

const PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/compare_sample_a.pdf",
);

/**
 * An on-disk profile: WebKit only loses a stored Blob's bytes when IndexedDB is
 * backed by files, so the default in-memory context passes with the bug present.
 */
const test = base.extend<{ diskContext: BrowserContext }>({
  diskContext: async (
    { playwright, browserName, viewport, baseURL },
    use,
    testInfo,
  ) => {
    const context = await playwright[browserName].launchPersistentContext(
      testInfo.outputPath("profile"),
      { viewport, baseURL },
    );
    await fulfillUnstubbedApis(context);
    await use(context);
    await context.close();
  },
});
test.use({ autoGoto: false });

async function openApp(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await seedCookieConsent(page);
  await bypassOnboarding(page);
  await mockAppApis(page);
  await page.goto("/editor", { waitUntil: "domcontentloaded" });
  return page;
}

const firstPage = (page: Page) =>
  page.locator('[data-page-index="0"] img').first();

test("a stored PDF opens from the library in every new tab", async ({
  diskContext,
}) => {
  const upload = await openApp(diskContext);
  await upload.getByTestId("file-input").setInputFiles(PDF);
  await expect(firstPage(upload)).toBeVisible({ timeout: 30_000 });

  let previous = upload;
  // Twice: the first reopen also writes to storage, and must not spoil the next.
  for (let reopen = 0; reopen < 2; reopen++) {
    const next = await openApp(diskContext);
    await previous.close();
    const row = fileRows(next, path.basename(PDF)).first();
    await expect(row).toBeVisible({ timeout: 30_000 });

    await viewFileRow(row);

    await expect(firstPage(next)).toBeVisible({ timeout: 20_000 });
    previous = next;
  }
});
