import path from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { uploadFiles } from "@editor/tests/helpers/ui-helpers";
import type { AccessibilityReport } from "@editor/types/checkAccessibility";

// The accessibility tool's actions are found in super search: a result opens
// the review on the file in the viewer at what it names, or the report at the
// control that sets it.

const UNTAGGED = path.join(
  import.meta.dirname,
  "../test-fixtures/paragraph-sample.pdf",
);
const TAGGED = path.join(
  import.meta.dirname,
  "../test-fixtures/tagged-sample.pdf",
);

/** Fails only on tab order, whose fix the report shows under its issue. */
const TAB_ORDER_REPORT: AccessibilityReport = {
  profile: "PDF/UA-1",
  tagged: true,
  declaresConformance: false,
  passesAutomatedChecks: false,
  issues: [
    {
      specification: "PDF/UA-1",
      clause: "7.18.3",
      testNumber: "1",
      message: "A page with annotations does not have /Tabs /S",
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
    pages: 2,
    hasTitle: true,
    displaysDocTitle: true,
    hasLanguage: true,
    language: "en-US",
    allFontsEmbedded: true,
    unembeddedFonts: 0,
    figures: 0,
    encrypted: false,
  },
};

/** Fails only on a font the file does not embed, whose fix the report shows under its issue. */
const FONT_REPORT: AccessibilityReport = {
  ...TAB_ORDER_REPORT,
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
  summary: {
    ...TAB_ORDER_REPORT.summary,
    allFontsEmbedded: false,
    unembeddedFonts: 1,
  },
};

interface EditorWindow {
  __editor_store?: {
    document: {
      structure: (pageIndex: number) => { addedElements: () => unknown[] };
    } | null;
  };
}

/** With no report, the check fails: the review reads the file itself. */
async function viewFile(
  page: Page,
  file: string,
  report?: AccessibilityReport,
) {
  await page.route("**/api/v1/security/accessibility-report", (route) =>
    report ? route.fulfill({ json: report }) : route.abort("connectionrefused"),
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

test("offers no accessibility button when the server has no accessibility tool", async ({
  page,
}) => {
  await page.route("**/api/v1/config/endpoints-availability", (route) =>
    route.fulfill({
      json: { "accessibility-report": { enabled: false, reason: "CONFIG" } },
    }),
  );
  await page.reload();
  await uploadFiles(page, TAGGED);

  await expect(page.getByTestId("viewer-edit-text")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("viewer-review-accessibility")).toHaveCount(0);
});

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

test("focuses the report's title field from a search result", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await viewFile(page, TAGGED, TAB_ORDER_REPORT);

  await selectSearchResult(page, "document title", /Set the document title/);

  await expect(page.getByTestId("a11y-report-title")).toBeFocused({
    timeout: 30_000,
  });
});

test("focuses the tab order fix under its issue from a search result", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await viewFile(page, TAGGED, TAB_ORDER_REPORT);

  await selectSearchResult(page, "tab order", /Make the tab order follow/);

  await expect(
    page.locator('[data-testid="a11y-fix-issue"][data-fix="tabOrder"]'),
  ).toBeFocused({ timeout: 30_000 });
});

test("focuses the embed fonts fix under its issue from a search result", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await viewFile(page, TAGGED, FONT_REPORT);

  await selectSearchResult(page, "embed fonts", /Embed fonts/);

  await expect(
    page.locator('[data-testid="a11y-fix-issue"][data-fix="embedFonts"]'),
  ).toBeFocused({ timeout: 30_000 });
});
