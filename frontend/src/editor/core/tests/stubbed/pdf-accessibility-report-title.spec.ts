import path from "path";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import type { AccessibilityReport } from "@editor/types/checkAccessibility";
import { expandFully } from "@editor/tests/stubbed/accessibilityReportHelpers";

// The report's Metadata area sets the document title: a typed title opens the file
// in the review, whose editor applies it, with DisplayDocTitle, as an undoable step.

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

  await field.fill("Quarterly results");
  await field.press("Enter");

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

// The fixture's title is only in its Info dictionary: the review opens it with
// nothing unsaved, and the title issue's fix writes it everywhere as an edit.
const TITLE_NOT_SHOWN: AccessibilityReport = {
  ...REPORT,
  issues: [
    {
      specification: "PDF/UA-1",
      clause: "7.1",
      testNumber: "10",
      message: "ViewerPreferences has no DisplayDocTitle true",
      tags: ["metadata"],
      severity: "error",
      occurrences: 1,
      autoFixable: false,
    },
  ],
  summary: { ...REPORT.summary, hasTitle: true, title: "Quarterly report" },
};

test("fixes a title the file has from the report's title issue", async ({
  page,
}) => {
  test.setTimeout(120_000);
  let checks = 0;
  await page.route("**/api/v1/security/accessibility-report", (route) => {
    checks += 1;
    return route.fulfill({ json: TITLE_NOT_SHOWN });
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
      return editor?.document && !editor.getState().loading
        ? {
            title: editor.document.documentTitle(),
            complete: editor.document.documentTitleComplete(),
            dirty: editor.getState().dirty,
          }
        : null;
    });
  await expect
    .poll(store, { timeout: 30_000 })
    .toEqual({ title: "Quarterly report", complete: false, dirty: false });

  const report = page.getByTestId("a11y-report");
  await expandFully(
    report.getByRole("button", { name: "Metadata & settings", exact: true }),
  );
  await expandFully(
    report.getByRole("button", {
      name: "Title isn't shown when opened",
      exact: true,
    }),
  );
  const fix = page.locator(
    '[data-testid="a11y-fix-issue"][data-fix="documentTitle"]',
  );
  await fix.click();

  await expect
    .poll(store, { timeout: 30_000 })
    .toEqual({ title: "Quarterly report", complete: true, dirty: true });
  await expect(fix).toBeDisabled();
  await expect(fix).toHaveText("Title fixed");

  expect(checks).toBe(1);
  await page.getByTestId("pdf-review-save").click();
  await expect
    .poll(store, { timeout: 30_000 })
    .toEqual({ title: "Quarterly report", complete: true, dirty: false });
  await expect.poll(() => checks, { timeout: 30_000 }).toBe(2);
});
