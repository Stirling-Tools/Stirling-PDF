import { useCallback } from "react";
import i18n from "i18next";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import {
  FPDF_ERR_PASSWORD,
  PdfiumOpenError,
} from "@editor/services/pdfiumService";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import {
  getPdfAccess,
  rememberPdfAccess,
} from "@editor/services/pdfAccessService";
import { assertPdfSessionEditable } from "@editor/services/pdfSessionUnlock";
import { loadPurview, purviewEnabled } from "@editor/services/purview";
import { readPdfiumAccess } from "@editor/utils/pdfiumAccess";
import { isNonPdfImage } from "@editor/utils/fileUtils";

const EAGER_PAGE_LIMIT = 5;
/** Work this long before letting the browser paint. */
const BACKGROUND_SLICE_MS = 50;

/** PDF readers accept the "%PDF-" signature anywhere in the first 1024 bytes. */
async function hasPdfHeader(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  return new TextDecoder("latin1").decode(head).includes("%PDF-");
}

/** Yield to the event loop so the React layer can paint progress. */
const yieldToBrowser = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Open a PDF in PDFium and lazily populate pages on first visibility. */
export function useDocumentLoader(store: EditorStore) {
  return useCallback(
    (file: File, password?: string) => loadDocument(store, file, password),
    [store],
  );
}

/**
 * Resolves true when the document on screen as this call settles is the one it
 * opened from `file`, even if a newer load has started but not yet replaced it.
 * On false `file` is not on screen (it failed, wants a password, or a newer
 * document replaced it), so the caller must leave the filename and workbench
 * file alone.
 */
export async function loadDocument(
  store: EditorStore,
  file: File,
  password?: string,
): Promise<boolean> {
  let installed: EditorDocument | null = null;
  const documentPassword = password ?? getPdfAccess(file)?.password;
  const token = store.beginLoad();
  store.setLoading(true);
  store.setProgress({
    stage: `Reading ${file.name}`,
    current: 0,
    total: 0,
  });
  try {
    // PDFium reports an image as a corrupted PDF, which sends the user looking
    // for damage instead of a conversion. The header check keeps a real PDF
    // with an image's name or type opening.
    if (isNonPdfImage(file) && !(await hasPdfHeader(file))) {
      throw new Error(
        i18n.t(
          "pdfTextEditor.error.imageNotPdf",
          "This file is an image, not a PDF. Convert it to PDF to edit it here.",
        ),
      );
    }
    await yieldToBrowser();
    const rightsManaged = purviewEnabled()
      ? await (await loadPurview())?.openedRightsManagedInput(file)
      : null;
    if (rightsManaged) assertPdfSessionEditable(getPdfAccess(file));
    const source = rightsManaged?.plaintext ?? file;
    const bytes = new Uint8Array(await source.arrayBuffer());
    if (!store.isCurrentLoad(token)) return false;
    store.setProgress({
      stage: "Parsing PDF",
      current: 0,
      total: 0,
    });
    await yieldToBrowser();
    const doc = await EditorDocument.open(bytes, documentPassword);
    try {
      if (!store.isCurrentLoad(token)) {
        doc.dispose();
        return false;
      }
      const access = rightsManaged
        ? getPdfAccess(file)
        : rememberPdfAccess(
            file,
            readPdfiumAccess(doc.module, doc.docPtr, documentPassword ?? ""),
          );
      assertPdfSessionEditable(access);
    } catch (error) {
      doc.dispose();
      throw error;
    }
    if (!store.isCurrentLoad(token)) {
      // A newer load superseded us before we installed our doc - free
      // it ourselves (setDocument never took ownership).
      try {
        doc.dispose();
      } catch {
        /* best-effort */
      }
      return false;
    }
    store.contentCopyAllowed =
      rightsManaged?.protection.permissions.copy !== false;
    await store.setDocument(doc);
    installed = doc;

    const total = doc.pageCount;
    const eager = Math.min(EAGER_PAGE_LIMIT, total);
    const snapshots: PageSnapshot[] = [];
    for (let i = 0; i < eager; i++) {
      store.setProgress({
        stage: `Reading page ${i + 1} of ${total}`,
        current: i,
        total,
      });
      await yieldToBrowser();
      // The check + synchronous read below run in one tick, so a
      // superseding load can only interpose here.
      if (!store.isCurrentLoad(token)) return store.document === doc;
      const page = doc.page(i);
      PdfiumTextReader.populate(doc, page, store.groupingMode);
      snapshots.push({
        pageIndex: i,
        width: page.width,
        height: page.height,
        dirty: false,
        revision: page.revision,
        runs: page.runs.map((r) => r.snapshot()),
        images: page.images.map((img) => img.snapshot()),
        shapes: page.shapes.map((shape) => shape.snapshot()),
        annotations: page.annotations,
        rules: page.rules,
        display: page.display.toData(),
      });
    }
    for (let i = eager; i < total; i++) {
      const page = doc.page(i);
      snapshots.push({
        pageIndex: i,
        width: page.width,
        height: page.height,
        dirty: false,
        revision: 0,
        runs: [],
        images: [],
        shapes: [],
        display: page.display.toData(),
      });
    }
    if (!store.isCurrentLoad(token)) return store.document === doc;
    store.publishPages(snapshots);
    store.setProgress({
      stage: "Ready",
      current: total,
      total,
    });
  } catch (err) {
    if (store.isCurrentLoad(token)) {
      // A password-protected PDF isn't a hard error.
      if (err instanceof PdfiumOpenError && err.code === FPDF_ERR_PASSWORD) {
        store.setPasswordRequired(file, documentPassword !== undefined);
      } else {
        store.setError(err instanceof Error ? err.message : String(err));
      }
    }
  } finally {
    // Only the winning load owns the loading/progress UI state.
    if (store.isCurrentLoad(token)) {
      store.setLoading(false);
      store.setProgress(null);
    }
  }
  return installed !== null && store.document === installed;
}

/** Read EVERY not-yet-loaded page in one pass and publish once. */
export function ensureAllPagesRead(store: EditorStore): void {
  const doc = store.document;
  if (!doc) return;
  let any = false;
  for (const p of store.getState().pages) {
    any = readPage(store, doc, p.pageIndex) || any;
  }
  if (any) publishAllPages(store);
}

/**
 * ensureAllPagesRead without blocking: reads a slice at a time, yielding
 * between slices, and publishes when done or cancelled. The returned function
 * cancels; it is safe to call after the read has finished.
 */
export function readAllPagesInBackground(store: EditorStore): () => void {
  let cancelled = false;
  void (async () => {
    const doc = store.document;
    if (!doc) return;
    const pending = store
      .getState()
      .pages.map((p) => p.pageIndex)
      .filter((i) => !doc.page(i).loaded);
    let any = false;
    // Yield before the first slice so whatever asked for the read paints first.
    let sliceStart = -Infinity;
    for (const pageIndex of pending) {
      if (performance.now() - sliceStart > BACKGROUND_SLICE_MS) {
        await yieldToBrowser();
        sliceStart = performance.now();
      }
      // A page read but never published would never get its overlays.
      if (cancelled || store.document !== doc) break;
      any = readPage(store, doc, pageIndex) || any;
    }
    if (any && store.document === doc) publishAllPages(store);
  })();
  return () => {
    cancelled = true;
  };
}

/** False when the page was already read or failed to read. */
function readPage(
  store: EditorStore,
  doc: EditorDocument,
  pageIndex: number,
): boolean {
  const page = doc.page(pageIndex);
  if (page.loaded) return false;
  try {
    // Lazy reads must surface failures like the eager path, not throw out of the observer.
    PdfiumTextReader.populate(doc, page, store.groupingMode);
    return true;
  } catch (err) {
    store.setError(err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Publish every page's snapshot as the document has it now. */
export function publishAllPages(store: EditorStore): void {
  const doc = store.document;
  if (!doc) return;
  const next = store.getState().pages.map((p) => {
    const page = doc.page(p.pageIndex);
    return {
      ...p,
      revision: page.revision,
      runs: page.runs.map((r) => r.snapshot()),
      images: page.images.map((img) => img.snapshot()),
      shapes: page.shapes.map((shape) => shape.snapshot()),
      annotations: page.annotations,
      rules: page.rules,
    };
  });
  store.publishPages(next);
}

/**
 * Only the never-published case: a page mid-edit has a revision ahead of its
 * snapshot too, and republishing it there would move the caret.
 */
function readButUnpublished(
  published: PageSnapshot | undefined,
  page: Page,
): boolean {
  return (
    !!published &&
    published.runs.length === 0 &&
    published.images.length === 0 &&
    (page.runs.length > 0 || page.images.length > 0)
  );
}

/**
 * Ensure a page's runs/images are loaded and published. A page the background
 * reader has loaded but not yet published is published here, so a lookup in
 * the store's snapshot right after this sees it.
 */
export function ensurePageRead(store: EditorStore, pageIndex: number): void {
  const doc = store.document;
  if (!doc) return;
  const page = doc.page(pageIndex);
  if (page.loaded) {
    if (!readButUnpublished(store.getState().pages[pageIndex], page)) return;
  } else {
    try {
      // Lazy reads must surface failures like the eager path, not throw out of the observer.
      PdfiumTextReader.populate(doc, page, store.groupingMode);
    } catch (err) {
      store.setError(err instanceof Error ? err.message : String(err));
      return;
    }
  }
  const state = store.getState();
  const next = state.pages.map((p) =>
    p.pageIndex === pageIndex
      ? {
          ...p,
          revision: page.revision,
          runs: page.runs.map((r) => r.snapshot()),
          images: page.images.map((img) => img.snapshot()),
          shapes: page.shapes.map((shape) => shape.snapshot()),
          annotations: page.annotations,
          rules: page.rules,
        }
      : p,
  );
  store.publishPages(next);
}
