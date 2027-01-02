import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { openInTextEditor } from "@editor/tests/helpers/pdf-text-editor";
import { downloadBytes } from "@editor/tests/stubbed/saveHelpers";
import type { Page } from "@playwright/test";
import path from "path";

const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);

interface SaveTrace {
  sawSaving: boolean;
  sawLoading: boolean;
  sawOverlay: boolean;
  sawLoadingCard: boolean;
  sawSavingCard: boolean;
  overlayLabels: string[];
}

interface EditorState {
  saving: boolean;
  loading: boolean;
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
  __saveDocBefore?: unknown;
  __stopSaveTrace?: () => void;
}

async function openEditor(page: Page): Promise<void> {
  await page.goto("/pdf-text-editor", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("pdf-editor-root")).toBeVisible({
    timeout: 30_000,
  });
  await openInTextEditor(page, SAMPLE_PDF);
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
      sawLoading: false,
      sawOverlay: false,
      sawLoadingCard: false,
      sawSavingCard: false,
      overlayLabels: [],
    };
    w.__saveTrace = trace;
    w.__saveDocBefore = store.document;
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
      if (card) {
        trace.sawLoadingCard = true;
        if (card.dataset.saving === "true") trace.sawSavingCard = true;
      }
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
      if (state.loading) trace.sawLoading = true;
      noteDom();
    });
    noteDom();
    w.__stopSaveTrace = () => {
      unsubscribe();
      observer.disconnect();
    };
  });
}

async function waitForSavedReload(page: Page): Promise<SaveTrace> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const w = window as unknown as EditorWindow;
          const state = w.__editor_store.getState();
          return (
            !!w.__editor_store.document &&
            w.__editor_store.document !== w.__saveDocBefore &&
            !state.saving &&
            !state.loading
          );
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

async function currentRunsText(page: Page): Promise<string> {
  return page.evaluate(() =>
    (window as unknown as EditorWindow).__editor_store
      .getState()
      .pages.flatMap((page) => page.runs.map((run) => run.text))
      .join("\n"),
  );
}

test.describe("PDF text editor - saving reloads the document", () => {
  test("save reloads the saved bytes with visible loading", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openEditor(page);
    await editFirstRun(page, "ZZRELOAD");

    await traceSave(page);
    await page.getByTestId("pdf-editor-save").click();
    const trace = await waitForSavedReload(page);

    expect(trace.sawSaving, "the store must enter the saving state").toBe(true);
    expect(
      trace.sawLoading,
      "saving must load the saved bytes back through the loader",
    ).toBe(true);
    expect(
      trace.sawOverlay,
      "a visible loading indicator must cover the editor while saving",
    ).toBe(true);
    expect(
      trace.overlayLabels.join(" "),
      "the loading indicator must say what it is doing",
    ).toContain("Saving document...");
    expect(
      trace.sawLoadingCard && trace.sawSavingCard,
      "the sidebar must show its saving progress card while saving",
    ).toBe(true);

    const state = await page.evaluate(() => {
      const s = (window as unknown as EditorWindow).__editor_store.getState();
      return { dirty: s.dirty, error: s.error, saving: s.saving };
    });
    expect(state).toEqual({ dirty: false, error: null, saving: false });
    expect(await currentRunsText(page)).toContain("ZZRELOAD");
    await expect(
      page.locator('[data-testid^="pdf-editor-run-p0-"]').filter({
        hasText: "ZZRELOAD",
      }),
      "the reloaded page must render the saved edit",
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("pdf-editor-saving")).toHaveCount(0);
    await expect(page.getByTestId("pdf-editor-loading")).toHaveCount(0);
  });

  test("download also reloads the saved bytes", async ({ page }) => {
    test.setTimeout(180_000);
    await openEditor(page);
    await editFirstRun(page, "ZZDOWNLOAD");

    await traceSave(page);
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("pdf-editor-download").click();
    const download = await downloadPromise;
    const bytes = await downloadBytes(download);
    expect(bytes.subarray(0, 4).toString("ascii")).toBe("%PDF");

    const trace = await waitForSavedReload(page);
    expect(trace.sawSaving).toBe(true);
    expect(trace.sawLoading).toBe(true);
    expect(trace.sawOverlay).toBe(true);
    expect(await currentRunsText(page)).toContain("ZZDOWNLOAD");
    await expect(
      page.locator('[data-testid^="pdf-editor-run-p0-"]').filter({
        hasText: "ZZDOWNLOAD",
      }),
    ).toBeVisible({ timeout: 30_000 });
  });
});
