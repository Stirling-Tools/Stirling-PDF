import { readFileSync } from "fs";
import path from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import type { AccessibilityReport } from "@editor/types/checkAccessibility";

// The tool panel's Tag everything button hands the file to the review, which
// tags every page; it works even when the check itself could not run. Fonts
// the report finds missing are embedded first, once the user agrees to the save.

const UNTAGGED = path.join(
  import.meta.dirname,
  "../test-fixtures/paragraph-sample.pdf",
);

/** Fails only on a font the file does not embed. */
const FONT_REPORT: AccessibilityReport = {
  profile: "PDF/UA-1",
  tagged: false,
  declaresConformance: false,
  passesAutomatedChecks: false,
  issues: [
    {
      specification: "PDF/UA-1",
      clause: "7.21.4.1",
      testNumber: "1",
      message: "The font program is not embedded",
      severity: "error",
      occurrences: 1,
      autoFixable: false,
    },
  ],
  humanChecks: [],
  automaticallyFixable: 0,
  needsInput: 1,
  figuresNeedingDescription: [],
  summary: {
    pages: 1,
    hasTitle: true,
    displaysDocTitle: true,
    hasLanguage: true,
    language: "en-US",
    allFontsEmbedded: false,
    unembeddedFonts: 1,
    figures: 0,
    encrypted: false,
  },
};

interface EditorWindow {
  __editor_store?: {
    state: { dirty: boolean };
    document: {
      structure: (pageIndex: number) => { addedElements: () => unknown[] };
    } | null;
  };
}

test("tags every page from the tool panel when the check can't reach the server", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.route("**/api/v1/security/accessibility-report", (route) =>
    route.abort("connectionrefused"),
  );
  await page.getByTestId("file-input").setInputFiles(UNTAGGED);
  await page
    .getByText("PDF accessibility", { exact: true })
    .first()
    .click({ timeout: 60_000 });

  const results = page.getByTestId("a11y-results");
  await expect(results).toContainText("The server didn't answer", {
    timeout: 30_000,
  });
  // The tool opens the review on its own once the viewer shows the file. Its
  // save bar lands under this button and its mount keeps the page busy, so a
  // click that races it can hit the bar instead.
  await expect(page.getByTestId("pdf-review-save")).toBeVisible({
    timeout: 30_000,
  });
  const tagEverything = page.getByTestId("a11y-tag-everything");
  await tagEverything.click();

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
  expect(
    await page.evaluate(
      () => (window as unknown as EditorWindow).__editor_store?.state.dirty,
    ),
  ).toBe(true);
  await expect(tagEverything).toBeEnabled();
});

/** Opens the file in the tool with a report missing a font; counts the embed requests. */
async function openWithMissingFont(page: Page): Promise<() => number> {
  await page.route("**/api/v1/security/accessibility-report", (route) =>
    route.fulfill({ json: FONT_REPORT }),
  );
  let embedRequests = 0;
  await page.route("**/api/v1/misc/embed-fonts", (route) => {
    embedRequests += 1;
    return route.fulfill({
      contentType: "application/pdf",
      body: readFileSync(UNTAGGED),
    });
  });
  await page.getByTestId("file-input").setInputFiles(UNTAGGED);
  await page
    .getByText("PDF accessibility", { exact: true })
    .first()
    .click({ timeout: 60_000 });
  await expect(page.getByTestId("pdf-review-save")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.locator('[data-testid="a11y-fix-issue"][data-fix="embedFonts"]'),
  ).toBeVisible({ timeout: 30_000 });
  return () => embedRequests;
}

function addedTags(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as EditorWindow).__editor_store?.document
        ?.structure(0)
        .addedElements().length ?? 0,
  );
}

test("embeds the fonts the report finds missing before tagging, once the user agrees", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const embedRequests = await openWithMissingFont(page);

  await page.getByTestId("a11y-tag-everything").click();
  await page.getByTestId("pdf-editor-embed-fonts-confirm").click();

  await expect.poll(embedRequests, { timeout: 30_000 }).toBe(1);
  await expect
    .poll(() => addedTags(page), { timeout: 30_000 })
    .toBeGreaterThan(0);
});

test("tags nothing when the user declines to embed the fonts", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const embedRequests = await openWithMissingFont(page);

  await page.getByTestId("a11y-tag-everything").click();
  await page.getByTestId("pdf-editor-embed-fonts-cancel").click();

  await expect(page.getByTestId("pdf-editor-embed-fonts-modal")).toBeHidden();
  await expect(page.getByTestId("a11y-tag-everything")).toBeEnabled();
  expect(await addedTags(page)).toBe(0);
  expect(embedRequests()).toBe(0);
});
