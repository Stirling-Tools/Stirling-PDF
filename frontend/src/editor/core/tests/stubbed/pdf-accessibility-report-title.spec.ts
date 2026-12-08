import path from "path";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import type { AccessibilityReport } from "@editor/types/checkAccessibility";

// The report's Metadata area sets the document title: Set title opens the file in
// the review, whose editor applies it, with DisplayDocTitle, as an undoable step.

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
      clause: "7.1",
      testNumber: "9",
      message: "Metadata has no dc:title",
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
    hasTitle: false,
    title: null,
    displaysDocTitle: false,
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
    document: {
      documentTitle: () => string | null;
      documentTitleComplete: () => boolean;
    } | null;
    getState: () => { dirty: boolean; loading: boolean };
  };
}

test("sets the document title from the report's Metadata area", async ({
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

  // The report is used only once the hidden editor's load has finished, which can
  // otherwise hold the main thread long enough to stall a click on a slow runner.
  await expect(page.getByTestId("pdf-editor-quick-tag")).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const store = (window as unknown as EditorWindow).__editor_store;
          return !!store?.document && !store.getState().loading;
        }),
      { timeout: 30_000 },
    )
    .toBe(true);

  const report = page.getByTestId("a11y-report");
  await report
    .getByRole("button", {
      name: "Metadata & settings",
      exact: true,
      expanded: false,
    })
    .click();
  const field = page.getByTestId("a11y-report-title");
  const set = page.getByTestId("a11y-report-title-set");

  await field.fill("Quarterly results");
  await set.click();

  const title = () =>
    page.evaluate(() => {
      const doc = (window as unknown as EditorWindow).__editor_store?.document;
      return doc
        ? { title: doc.documentTitle(), complete: doc.documentTitleComplete() }
        : null;
    });
  await expect
    .poll(title, { timeout: 30_000 })
    .toEqual({ title: "Quarterly results", complete: true });
  await expect(field).toHaveValue("Quarterly results");
  await expect(set).toBeDisabled();

  // Waits for Save like a tag edit, so it never saves tag edits still pending.
  const dirty = () =>
    page.evaluate(
      () =>
        (window as unknown as EditorWindow).__editor_store?.getState().dirty ??
        null,
    );
  expect(await dirty()).toBe(true);
  expect(checks).toBe(1);
  await page.getByTestId("pdf-review-save").click();
  await expect.poll(dirty, { timeout: 30_000 }).toBe(false);
  await expect.poll(() => checks, { timeout: 30_000 }).toBe(2);
});
