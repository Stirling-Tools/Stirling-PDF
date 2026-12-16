import path from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { uploadFiles } from "@editor/tests/helpers/ui-helpers";

// The review's actions are found in super search: a result opens the review on
// the file in the viewer, at what the result names, from outside the tool.

const UNTAGGED = path.join(
  import.meta.dirname,
  "../test-fixtures/paragraph-sample.pdf",
);
const TAGGED = path.join(
  import.meta.dirname,
  "../test-fixtures/tagged-sample.pdf",
);

interface EditorWindow {
  __editor_store?: {
    document: {
      structure: (pageIndex: number) => { addedElements: () => unknown[] };
    } | null;
  };
}

async function viewFile(page: Page, file: string) {
  // The check needs no server here: the review reads the file itself.
  await page.route("**/api/v1/security/accessibility-report", (route) =>
    route.abort("connectionrefused"),
  );
  await uploadFiles(page, file);
  await expect(page.getByTestId("viewer-review-accessibility")).toBeVisible({
    timeout: 30_000,
  });
}

async function selectSearchResult(page: Page, query: string, name: RegExp) {
  const input = page.locator("#super-search-input");
  await input.click();
  await input.fill(query);
  await page.getByRole("option", { name }).first().click();
}

test("auto-tags the file in view from a search result", async ({ page }) => {
  test.setTimeout(120_000);
  await viewFile(page, UNTAGGED);

  await selectSearchResult(page, "auto-tag", /Auto-tag/);

  await expect(page.getByTestId("pdf-editor-quick-tag")).toBeVisible({
    timeout: 30_000,
  });
  const addedTags = () =>
    page.evaluate(
      () =>
        (window as unknown as EditorWindow).__editor_store?.document
          ?.structure(0)
          .addedElements().length ?? 0,
    );
  await expect.poll(addedTags, { timeout: 30_000 }).toBeGreaterThan(0);
});

test("opens the reading order from a search result", async ({ page }) => {
  test.setTimeout(120_000);
  await viewFile(page, TAGGED);

  await selectSearchResult(page, "reading order", /Reading order/);

  await expect(page.getByTestId("pdf-editor-reading-order")).toBeVisible({
    timeout: 30_000,
  });
});
