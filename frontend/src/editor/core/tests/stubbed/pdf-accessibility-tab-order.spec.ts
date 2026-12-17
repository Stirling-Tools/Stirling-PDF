import path from "path";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import type { AccessibilityReport } from "@editor/types/checkAccessibility";
import { expandFully } from "@editor/tests/stubbed/accessibilityReportHelpers";

// The tab order issue's fix has every page tab in structure order, as an unsaved
// edit in the review that the next Save writes.

const FIXTURE = path.join(
  import.meta.dirname,
  "../test-fixtures/tagged-sample.pdf",
);

const REPORT: AccessibilityReport = {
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

interface EditorWindow {
  __editor_store?: {
    document: { tabOrderFollowsStructure: () => boolean } | null;
    getState: () => { dirty: boolean; loading: boolean };
  };
}

test("makes the tab order follow the tags from the report's fix, saved with Save", async ({
  page,
}) => {
  test.setTimeout(120_000);
  let checks = 0;
  await page.route("**/api/v1/security/accessibility-report", (route) => {
    checks += 1;
    return route.fulfill({ json: REPORT });
  });
  await page.getByTestId("file-input").setInputFiles(FIXTURE);
  await page
    .getByText("PDF accessibility", { exact: true })
    .first()
    .click({ timeout: 60_000 });
  await expect(page.getByTestId("pdf-editor-quick-tag")).toBeVisible({
    timeout: 30_000,
  });

  const store = () =>
    page.evaluate(() => {
      const editor = (window as unknown as EditorWindow).__editor_store;
      return {
        followsStructure: editor?.document?.tabOrderFollowsStructure() ?? null,
        dirty: editor?.getState().dirty ?? null,
      };
    });
  await expect
    .poll(async () => (await store()).followsStructure, { timeout: 30_000 })
    .toBe(false);

  const report = page.getByTestId("a11y-report");
  await expandFully(
    report.getByRole("button", { name: "Tags & structure", exact: true }),
  );
  await expandFully(
    report.getByRole("button", {
      name: "Tab order doesn't follow the document",
      exact: true,
    }),
  );
  const fix = page.locator(
    '[data-testid="a11y-fix-issue"][data-fix="tabOrder"]',
  );
  await fix.click();

  await expect
    .poll(store, { timeout: 30_000 })
    .toEqual({ followsStructure: true, dirty: true });
  await expect(fix).toBeDisabled();
  await expect(fix).toHaveText("Tab order follows the tags");

  expect(checks).toBe(1);
  await page.getByTestId("pdf-review-save").click();
  await expect
    .poll(store, { timeout: 30_000 })
    .toEqual({ followsStructure: true, dirty: false });
  await expect.poll(() => checks, { timeout: 30_000 }).toBe(2);
});
