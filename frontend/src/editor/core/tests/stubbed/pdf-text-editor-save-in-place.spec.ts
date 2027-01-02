import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  openInTextEditor,
  scrollToEditorPage,
} from "@editor/tests/helpers/pdf-text-editor";
import { downloadBytes } from "@editor/tests/stubbed/saveHelpers";
import type { Page } from "@playwright/test";
import path from "path";

const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);
const MANY_PAGES_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/many-pages-sample.pdf",
);

interface SaveTrace {
  sawSaving: boolean;
  sawOverlay: boolean;
  sawSavingCard: boolean;
  overlayLabels: string[];
}

interface EditorState {
  saving: boolean;
  error: string | null;
  dirty: boolean;
  pages: Array<{ runs: Array<{ text: string }> }>;
}

interface EditorWindow {
  __editor_store: {
    document: unknown;
    getState(): EditorState;
    subscribe(listener: (state: EditorState) => void): () => void;
  };
  __saveTrace?: SaveTrace;
  __docBefore?: unknown;
  __editorPageBefore?: Element | null;
  __viewerPagesBefore?: Element[];
  __stopSaveTrace?: () => void;
}

async function openEditor(page: Page, file = SAMPLE_PDF): Promise<void> {
  await page.goto("/pdf-text-editor", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("pdf-editor-root")).toBeVisible({
    timeout: 30_000,
  });
  await openInTextEditor(page, file);
  await expect(page.getByTestId("pdf-editor-page-0")).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    page.locator('[data-testid^="pdf-editor-run-p0-"]').first(),
  ).toBeVisible({ timeout: 30_000 });
}

async function editFirstRun(page: Page, marker: string): Promise<void> {
  const firstRun = page.locator('[data-testid^="pdf-editor-run-p0-"]').first();
  await expect(firstRun).toBeVisible({ timeout: 30_000 });
  const id = (await firstRun.getAttribute("data-testid")) ?? "";
  await page.evaluate(
    ([testId, inserted]) => {
      const el = document.querySelector<HTMLElement>(
        `[data-testid="${testId}"]`,
      );
      if (!el) throw new Error("run not found");
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.execCommand("insertText", false, inserted);
    },
    [id, marker],
  );
  await expect(firstRun).toContainText(marker);
  await expect(page.getByTestId("pdf-editor-save")).toBeEnabled({
    timeout: 15_000,
  });
}

async function traceSave(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as EditorWindow;
    const store = w.__editor_store;
    const trace: SaveTrace = {
      sawSaving: false,
      sawOverlay: false,
      sawSavingCard: false,
      overlayLabels: [],
    };
    w.__saveTrace = trace;
    w.__docBefore = store.document;
    w.__editorPageBefore = document.querySelector(
      '[data-testid="pdf-editor-page-0"]',
    );
    w.__viewerPagesBefore = Array.from(
      document.querySelectorAll("[data-page-index]"),
    );
    const noteDom = () => {
      const overlay = document.querySelector<HTMLElement>(
        '[data-testid="pdf-editor-saving"]',
      );
      if (overlay) {
        trace.sawOverlay = true;
        const label = (overlay.textContent ?? "").trim();
        if (label && !trace.overlayLabels.includes(label)) {
          trace.overlayLabels.push(label);
        }
      }
      const card = document.querySelector<HTMLElement>(
        '[data-testid="pdf-editor-loading"]',
      );
      if (card?.dataset.saving === "true") trace.sawSavingCard = true;
    };
    const observer = new MutationObserver(noteDom);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
    const unsubscribe = store.subscribe((state) => {
      if (state.saving) trace.sawSaving = true;
      noteDom();
    });
    noteDom();
    w.__stopSaveTrace = () => {
      unsubscribe();
      observer.disconnect();
    };
  });
}

async function waitForSaveDone(page: Page): Promise<SaveTrace> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const w = window as unknown as EditorWindow;
          const state = w.__editor_store.getState();
          return !state.saving && !state.dirty;
        }),
      { timeout: 60_000 },
    )
    .toBe(true);
  await expect(page.getByTestId("pdf-editor-save")).toBeDisabled({
    timeout: 60_000,
  });
  const trace = await page.evaluate(() => {
    const w = window as unknown as EditorWindow;
    w.__stopSaveTrace?.();
    return w.__saveTrace ?? null;
  });
  expect(trace).not.toBeNull();
  return trace!;
}

async function expectLiveDocumentKept(page: Page): Promise<void> {
  const state = await page.evaluate(() => {
    const w = window as unknown as EditorWindow;
    return {
      sameDoc: w.__editor_store.document === w.__docBefore,
      sameEditorPage: w.__editorPageBefore?.isConnected === true,
      sameViewerPages: (w.__viewerPagesBefore ?? []).every(
        (el) => el.isConnected,
      ),
      dirty: w.__editor_store.getState().dirty,
      error: w.__editor_store.getState().error,
    };
  });
  expect(state).toEqual({
    sameDoc: true,
    sameEditorPage: true,
    sameViewerPages: true,
    dirty: false,
    error: null,
  });
}

test.describe("PDF text editor - saving in place", () => {
  test("save shows loading and keeps the live document mounted", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openEditor(page);
    await editFirstRun(page, "ZZRELOAD");

    await traceSave(page);
    await page.getByTestId("pdf-editor-save").click();
    const trace = await waitForSaveDone(page);

    expect(trace.sawSaving, "the store must enter the saving state").toBe(true);
    expect(
      trace.sawOverlay,
      "a visible loading indicator must cover the editor while saving",
    ).toBe(true);
    expect(
      trace.overlayLabels.join(" "),
      "the loading indicator must say what it is doing",
    ).toContain("Saving document...");
    expect(
      trace.sawSavingCard,
      "the sidebar must show its saving progress card while saving",
    ).toBe(true);
    await expectLiveDocumentKept(page);

    // The edit survives and its undo step is still live after the save.
    expect(
      await page.evaluate(() =>
        (window as unknown as EditorWindow).__editor_store
          .getState()
          .pages.flatMap((p) => p.runs.map((r) => r.text))
          .join("\n"),
      ),
    ).toContain("ZZRELOAD");
    await expect(page.getByTestId("pdf-editor-undo")).toBeEnabled();
    await page.getByTestId("pdf-editor-undo").click();
    await expect(page.getByTestId("pdf-editor-save")).toBeEnabled({
      timeout: 15_000,
    });
    await expect(page.getByTestId("pdf-editor-redo")).toBeEnabled();
    await page.getByTestId("pdf-editor-redo").click();
    await expect(page.getByTestId("pdf-editor-save")).toBeDisabled({
      timeout: 15_000,
    });

    await expect(page.getByTestId("pdf-editor-saving")).toHaveCount(0);
    await expect(page.getByTestId("pdf-editor-loading")).toHaveCount(0);
  });

  test("save keeps zoom, scroll and page nodes; leaving refreshes the viewer", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openEditor(page, MANY_PAGES_PDF);
    await editFirstRun(page, "ZZSCROLL");
    await scrollToEditorPage(page, 2);
    const pageTopBefore = await page
      .locator('[data-page-index="2"]')
      .first()
      .evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const zoomBefore = await page
      .getByTestId("viewer-zoom-input")
      .first()
      .inputValue();

    await traceSave(page);
    await page.getByTestId("pdf-editor-save").click();
    await waitForSaveDone(page);
    await expectLiveDocumentKept(page);

    expect(
      await page.getByTestId("viewer-zoom-input").first().inputValue(),
    ).toBe(zoomBefore);
    await expect
      .poll(async () =>
        Math.abs(
          (await page
            .locator('[data-page-index="2"]')
            .first()
            .evaluate((el) => Math.round(el.getBoundingClientRect().top))) -
            pageTopBefore,
        ),
      )
      .toBeLessThanOrEqual(2);

    // Closing the editor hands the pages back to the viewer, which now reloads
    // the saved bytes into its own live document.
    await page
      .getByRole("button", { name: "Ruler / Measure", exact: true })
      .click();
    await expect(page.getByTestId("pdf-editor-page-0")).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as EditorWindow;
          return (w.__viewerPagesBefore ?? []).every((el) => !el.isConnected)
            ? document.querySelectorAll("[data-page-index]").length
            : 0;
        }),
      )
      .toBeGreaterThan(0);
  });

  test("download also saves in place and returns the edited PDF", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openEditor(page);
    await editFirstRun(page, "ZZDOWNLOAD");

    await traceSave(page);
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("pdf-editor-download").click();
    const download = await downloadPromise;
    const bytes = await downloadBytes(download);
    expect(bytes.subarray(0, 4).toString("ascii")).toBe("%PDF");

    const trace = await waitForSaveDone(page);
    expect(trace.sawSaving).toBe(true);
    expect(trace.sawOverlay).toBe(true);
    await expectLiveDocumentKept(page);
    expect(
      await page.evaluate(() =>
        (window as unknown as EditorWindow).__editor_store
          .getState()
          .pages.flatMap((p) => p.runs.map((r) => r.text))
          .join("\n"),
      ),
    ).toContain("ZZDOWNLOAD");
  });
});
