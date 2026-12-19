import i18n from "i18next";
import { onPdfiumAbort } from "@editor/services/pdfiumService";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  HistoryStack,
  HistoryStepError,
} from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { Selection } from "@editor/tools/pdfTextEditor/store/Selection";
import { pageGuides } from "@editor/tools/pdfTextEditor/util/guides";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import {
  PdfiumModelSync,
  type ModelSyncResult,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumModelSync";
import { resetFontHelperCaches } from "@editor/tools/pdfTextEditor/charcode/FontHelpers";
import { resetCmapCache } from "@editor/tools/pdfTextEditor/charcode/CmapResolver";
import { resetContentStreamCache } from "@editor/tools/pdfTextEditor/charcode/ContentStreamResolver";
import {
  forgetDroppedChars,
  getDroppedBase14Chars,
  resetCharCoverageCache,
  resetDroppedBase14Chars,
  resetOnPageAdvCache,
  resetPerCharBranchPtrs,
} from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import type {
  Command,
  PageRepaintArea,
} from "@editor/tools/pdfTextEditor/commands/Command";
import { unionRect } from "@editor/tools/pdfTextEditor/model/affine";
import type { FileId } from "@editor/types/file";
import { AdoptTableCommand } from "@editor/tools/pdfTextEditor/commands/AdoptTableCommand";
import {
  adoptedTableId,
  adoptedTableModel,
  overlaps,
} from "@editor/tools/pdfTextEditor/util/tableAdoption";
import type { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import type {
  GroupingMode,
  PageSnapshot,
  TableSnapshot,
  TextRunSnapshot,
  WidthMode,
} from "@editor/tools/pdfTextEditor/types";
import { resetEmbeddedFaces } from "@editor/tools/pdfTextEditor/util/embeddedFace";
import { resetFontCompletions } from "@editor/tools/pdfTextEditor/util/documentFontCompletion";
import { resetDocumentFontStyles } from "@editor/tools/pdfTextEditor/util/documentFontStyle";
import {
  loadScriptScanFaces,
  scanScriptsOf,
  scriptFacesCover,
  takeUndrawnScriptText,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";
import { SyncParagraphFormatCommand } from "@editor/tools/pdfTextEditor/commands/paragraphFormat";
import {
  captureFormats,
  carryFormats,
} from "@editor/tools/pdfTextEditor/util/carriedFormats";

/** Drop EVERY per-document charcode/glyph cache. */
function resetCharcodeCaches(): void {
  resetFontHelperCaches();
  resetCmapCache();
  resetContentStreamCache();
  resetOnPageAdvCache();
  // The per-char ptr set is doc-scoped since PDFium reuses pointers.
  resetPerCharBranchPtrs();
  // The dropped-char record is per-session/per-document, not pointer-keyed.
  resetDroppedBase14Chars();
  resetCharCoverageCache();
  // FontFaces are keyed by font pointer, which PDFium reuses across documents.
  resetEmbeddedFaces();
  resetFontCompletions();
  resetDocumentFontStyles();
}

export type InteractionMode = "select" | "addText" | "addTable";

export interface LoadProgress {
  /** Stage description shown in the loader: "Reading file", "Parsing PDF", "Loading page 3/60", etc. */
  stage: string;
  /** Completed work units (e.g. pages loaded). */
  current: number;
  /** Total work units (e.g. total pages). 0 when unknown. */
  total: number;
}

export interface EditorViewState {
  hasDocument: boolean;
  pageCount: number;
  pages: PageSnapshot[];
  /** Document-level dirty bit (any page dirty). */
  dirty: boolean;
  /** The catalog /Lang as the session has it; null when unknown. */
  documentLanguage: string | null;
  /** Every language the document is read in: its own and each element's. */
  languagesInUse: string[];
  /** The PDF/UA part the session declares; null for none. */
  conformanceClaim: number | null;
  /** Whether the saved file will declare itself tagged (EditorDocument.markedTagged). */
  markedTagged: boolean;
  /** The document's title as the session has it; null for none. */
  documentTitle: string | null;
  /** See EditorDocument.documentTitleComplete. */
  documentTitleComplete: boolean;
  /** See EditorDocument.tabOrderFollowsStructure. */
  tabOrderFollowsStructure: boolean;
  /** Async lifecycle markers. */
  loading: boolean;
  /** True once the first page's bitmap has actually painted in PageView. */
  firstPageRendered: boolean;
  /** Detailed progress for the loading state. */
  progress: LoadProgress | null;
  error: string | null;
  /**
   * The document was dropped because its PDFium aborted. `error` says so until
   * the next load, which runs on a fresh engine.
   */
  documentLost: boolean;
  // Set when a load hit a password-protected PDF and the UI should prompt.
  // `retry` is true after a wrong password so the prompt can say so.
  passwordPrompt: { fileName: string; retry: boolean } | null;
  /** What clicks on the page area do. */
  mode: InteractionMode;
  /** How the reader clusters source text into editable runs. */
  groupingMode: GroupingMode;
  // How an editable text box resizes as the user types more than fits: -
  // "grow": the box widens to the right, never wrapping.
  widthMode: WidthMode;
  /** Show per-page rulers and alignment guides. */
  showRulers: boolean;
  findOpen: boolean;
  helpOpen: boolean;
  mobileSheet: MobileSheet | null;
}

export type MobileSheet = "style" | "details";

const POSITION_REFRESH_MS = 600;

// Longest the engine's pen positions may stay stale while the user keeps
// typing. Past this the debounce above stops being postponed and runs anyway.
const POSITION_REFRESH_MAX_STALL_MS = 100;

const INITIAL: EditorViewState = {
  hasDocument: false,
  pageCount: 0,
  pages: [],
  dirty: false,
  documentLanguage: null,
  languagesInUse: [],
  conformanceClaim: null,
  markedTagged: false,
  documentTitle: null,
  documentTitleComplete: false,
  tabOrderFollowsStructure: false,
  loading: false,
  firstPageRendered: false,
  progress: null,
  error: null,
  documentLost: false,
  passwordPrompt: null,
  mode: "select",
  groupingMode: "auto",
  widthMode: "grow",
  showRulers: false,
  findOpen: false,
  helpOpen: false,
  mobileSheet: null,
};

// Single observable store for the editor's React layer. Components never reach
// into PDFium directly - they dispatch commands.
export class EditorStore {
  readonly history: HistoryStack;
  private readonly pendingRedraws = new Set<Promise<void>>();
  private lineageId = 0;
  private batching = 0;
  readonly selection: Selection;
  /**
   * The workbench file the document was opened from and the name it saves
   * under. Kept with the document, which outlives the editor's panel when a
   * layout change remounts it.
   */
  source: { fileId: FileId | null; fileName: string | null } = {
    fileId: null,
    fileName: null,
  };
  private doc: EditorDocument | null;
  private state: EditorViewState;
  private listeners: Set<(s: EditorViewState) => void>;
  // The undo-stack TOP at the last save; the doc is dirty when the current top
  // is a different command object.
  private savedTop: Command | null = null;
  /** True when edits were baked into the stream (e.g. grouping-mode switch). */
  private bakedDirty = false;
  private positionRefreshTimer: number | null = null;
  /** When the debounced position refresh last actually ran. */
  private lastPositionRefreshAt = 0;
  /** Monotonic token so a superseded async load can detect it lost the race. */
  private loadToken = 0;
  /** File awaiting a password retry; held off the view state (not serialisable). */
  private _pendingPasswordFile: File | null = null;
  private nearViewportPages = new Set<number>();
  private nearViewportListeners = new Set<() => void>();
  private readonly stopWatchingAborts: () => void;

  constructor() {
    this.history = new HistoryStack();
    this.selection = new Selection();
    this.doc = null;
    this.state = INITIAL;
    this.listeners = new Set();
    this.stopWatchingAborts = onPdfiumAbort((module) => {
      if (this.doc?.module === module) this.dropLostDocument();
    });
  }

  get document(): EditorDocument | null {
    return this.doc;
  }

  getState(): EditorViewState {
    return this.state;
  }

  subscribe(listener: (s: EditorViewState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setLoading(loading: boolean): void {
    // Starting a load clears any stale error.
    if (loading) {
      this.patch({ loading: true, error: null, documentLost: false });
    } else {
      this.patch({ loading: false, progress: null });
    }
  }

  setProgress(progress: LoadProgress | null): void {
    this.patch({ progress });
  }

  markFirstPageRendered(): void {
    if (this.state.firstPageRendered) return;
    this.patch({ firstPageRendered: true });
  }

  setError(error: string | null): void {
    // The operation the abort interrupted fails too as it unwinds, and its
    // message would hide why the document closed.
    if (this.state.documentLost && error !== null) return;
    this.patch({ error, loading: false });
  }

  /** A load needs a password. */
  setPasswordRequired(file: File, retry: boolean): void {
    this._pendingPasswordFile = file;
    this.patch({
      passwordPrompt: { fileName: file.name, retry },
      loading: false,
      error: null,
    });
  }

  /** Dismiss the password prompt (cancel or success) and drop the pending file. */
  clearPasswordPrompt(): void {
    this._pendingPasswordFile = null;
    if (this.state.passwordPrompt) this.patch({ passwordPrompt: null });
  }

  get pendingPasswordFile(): File | null {
    return this._pendingPasswordFile;
  }

  setMode(mode: InteractionMode): void {
    this.patch({ mode });
  }

  toggleMode(mode: InteractionMode): void {
    this.setMode(this.state.mode === mode ? "select" : mode);
  }

  setWidthMode(widthMode: WidthMode): void {
    this.patch({ widthMode });
  }

  setShowRulers(showRulers: boolean): void {
    this.patch({ showRulers });
  }

  setFindOpen(findOpen: boolean): void {
    if (this.state.findOpen === findOpen) return;
    this.patch({ findOpen });
  }

  setPageNearViewport(pageIndex: number, near: boolean): void {
    if (this.nearViewportPages.has(pageIndex) === near) return;
    if (near) this.nearViewportPages.add(pageIndex);
    else this.nearViewportPages.delete(pageIndex);
    for (const listener of [...this.nearViewportListeners]) listener();
  }

  isPageNearViewport(pageIndex: number): boolean {
    return this.nearViewportPages.has(pageIndex);
  }

  subscribeNearViewport(listener: () => void): () => void {
    this.nearViewportListeners.add(listener);
    return () => this.nearViewportListeners.delete(listener);
  }

  /** Returns whether find is now open. */
  toggleFindOpen(): boolean {
    this.setFindOpen(!this.state.findOpen);
    return this.state.findOpen;
  }

  setHelpOpen(helpOpen: boolean): void {
    if (this.state.helpOpen === helpOpen) return;
    this.patch({ helpOpen });
  }

  setMobileSheet(mobileSheet: MobileSheet | null): void {
    if (this.state.mobileSheet === mobileSheet) return;
    this.patch({ mobileSheet });
  }

  get groupingMode(): GroupingMode {
    return this.state.groupingMode;
  }

  // Switch how source text is clustered into runs (Auto = detect paragraphs,
  // Line = one run per source line).
  setGroupingMode(mode: GroupingMode): void {
    if (this.state.groupingMode === mode) return;
    const doc = this.doc;
    if (!doc) {
      this.patch({ groupingMode: mode });
      return;
    }
    // Re-reading rebuilds run IDs, so the undo history can't survive the switch
    // and is cleared.
    const wasDirty = this.isDirty();
    // Flushes first: the rebuilt runs must reflect the user's current edits.
    carryFormats(doc, captureFormats(doc));
    this.repopulateAllPages(doc, mode);
    this.history.clear();
    this.savedTop = null;
    this.bakedDirty = wasDirty;
    this.selection.clear();
    const pages: PageSnapshot[] = this.state.pages.map((p) => {
      const live = doc.page(p.pageIndex);
      if (!live.loaded) return p;
      return {
        ...p,
        revision: live.revision,
        runs: live.runs.map((r) => r.snapshot()),
        images: live.images.map((img) => img.snapshot()),
        shapes: live.shapes.map((shape) => shape.snapshot()),
        // Regrouping re-populates the page, which re-reads its annotations.
        annotations: live.annotations,
        tables: [],
        rules: live.rules,
      };
    });
    this.patch({ groupingMode: mode, pages, dirty: this.isDirty() });
  }

  /** Begin a load and return a token. */
  beginLoad(): number {
    return ++this.loadToken;
  }

  /** Identifies the latest document load, including workbench and password opens. */
  get currentLoadToken(): number {
    return this.loadToken;
  }

  isCurrentLoad(token: number): boolean {
    return this.loadToken === token;
  }

  get lineage(): number {
    return this.lineageId;
  }

  async setDocument(doc: EditorDocument): Promise<void> {
    this.lineageId++;
    this.disposeDocumentIfAny();
    resetCharcodeCaches();
    this.doc = doc;
    doc.onArtifactKinds(() => {
      if (this.doc === doc) this.resnapshot();
    });
    this.history.clear();
    this.savedTop = null;
    this.bakedDirty = false;
    this.selection.clear();
    pageGuides.clear();
    this._pendingPasswordFile = null;
    this.patch({
      hasDocument: true,
      pageCount: doc.pageCount,
      pages: [],
      dirty: false,
      documentLanguage: doc.documentLanguage(),
      languagesInUse: doc.languagesInUse(),
      conformanceClaim: doc.conformanceClaim(),
      markedTagged: doc.markedTagged(),
      documentTitle: doc.documentTitle(),
      documentTitleComplete: doc.documentTitleComplete(),
      tabOrderFollowsStructure: doc.tabOrderFollowsStructure(),
      loading: false,
      firstPageRendered: false,
      error: null,
      documentLost: false,
      passwordPrompt: null,
    });
  }

  clearDocument(): void {
    this.loadToken++;
    this.disposeDocumentIfAny();
    resetCharcodeCaches();
    this.history.clear();
    this.savedTop = null;
    this.bakedDirty = false;
    this.selection.clear();
    this._pendingPasswordFile = null;
    this.state = INITIAL;
    this.notify();
  }

  /**
   * Drops a document whose PDFium aborted. Not disposed: any call into an
   * aborted module can abort again or write over freed memory.
   */
  private dropLostDocument(): void {
    this.loadToken++;
    this.doc = null;
    resetCharcodeCaches();
    this.history.clear();
    this.savedTop = null;
    this.bakedDirty = false;
    this.selection.clear();
    this._pendingPasswordFile = null;
    this.state = {
      ...INITIAL,
      documentLost: true,
      error: i18n.t(
        "pdfTextEditor.error.documentLost",
        "The PDF engine stopped working, so this document was closed and its unsaved changes were lost. The file itself hasn't changed. Very large documents can cause this.",
      ),
    };
    this.notify();
  }

  /** Mark the current edit state as saved; clears the dirty indicator. */
  savedPosition(): Command | null {
    this.history.breakCoalescing();
    return this.history.peekUndo();
  }

  markSaved(position?: Command | null): void {
    // Break the coalesce burst so a post-save keystroke is a new dirtying step.
    this.history.breakCoalescing();
    const saved = position === undefined ? this.history.peekUndo() : position;
    this.savedTop = saved;
    this.bakedDirty = false;
    this.patch({ dirty: this.isDirty() });
  }

  // Promote a recognized table to an editable session table.
  //
  // Paragraph grouping merges a whole table column into one run, so the same
  // run would back several cells and a structural edit would move it once per
  // cell. Splitting those runs first is what gives every cell its own text -
  // that part and its grid share an undo step. A grid needing no splits is
  // session state and must not mark the file unsaved.
  adoptTable(table: TableSnapshot): void {
    if (!this.doc) return;
    const page = this.doc.page(table.pageIndex);
    if (!page) return;
    const baseId = adoptedTableId(table);
    const existing = page.tables.find(
      (t) => t.adopted && overlaps(t.snapshot().bounds, table.bounds),
    );
    if (existing) {
      existing.editing = true;
      page.bumpRevision();
      this.resnapshot();
      return;
    }

    const merged = [...new Set(table.cells.flatMap((c) => c.runIds))].filter(
      (id) => (page.findRun(id)?.paragraphMemberPtrs.length ?? 0) >= 2,
    );
    let id = baseId;
    let suffix = 2;
    while (page.tables.some((t) => t.id === id))
      id = `${table.id}-${suffix++}-editable`;
    if (merged.length > 0) {
      this.dispatch(new AdoptTableCommand(table, id, merged));
      return;
    }
    page.tables = [
      ...page.tables,
      adoptedTableModel(this.doc.module, page, {
        ...table,
        id,
      }),
    ];
    page.bumpRevision();
    this.resnapshot();
  }

  /** Drop an adopted grid; the text it wrapped is untouched. */
  releaseTable(pageIndex: number, tableId: string): void {
    if (!this.doc) return;
    const page = this.doc.page(pageIndex);
    if (!page) return;
    if (!page.tables.some((t) => t.id === tableId)) return;
    const model = page.tables.find((t) => t.id === tableId);
    if (!model?.adopted) return;
    model.editing = false;
    page.bumpRevision();
    this.resnapshot();
  }

  /** Record a command the caller already applied as one undo step, re-snapshot, and notify. */
  recordApplied(cmd: Command): void {
    if (!this.doc) return;
    this.history.record(cmd);
    this.resnapshot();
    this.patch({ dirty: this.isDirty() });
  }

  batchNow(changes: () => void): void {
    this.history.breakCoalescing();
    const mark = this.history.mark;
    try {
      changes();
    } finally {
      this.endBatch(mark);
    }
  }

  async batch(changes: () => Promise<unknown>): Promise<void> {
    this.history.breakCoalescing();
    const mark = this.history.mark;
    this.batching++;
    try {
      await changes();
    } finally {
      this.batching--;
      this.endBatch(mark);
    }
  }

  private endBatch(mark: number): void {
    this.history.mergeSince(mark);
    this.patch({ dirty: this.isDirty() });
  }

  private get historyDoc(): EditorDocument | null {
    const busy = this.state.loading || this.batching;
    return busy ? null : this.doc;
  }

  /** Apply a command via the history stack, re-snapshot, and notify. */
  dispatch(cmd: Command): void {
    if (!this.doc) return;
    const before = cmd.repaintArea?.(this.doc) ?? null;
    const fromRevision = before ? this.doc.page(before.pageIndex).revision : -1;
    takeUndrawnScriptText();
    const droppedBefore = new Set(getDroppedBase14Chars());
    try {
      this.history.execute(cmd, this.doc);
    } catch (err) {
      // A step taken back drew nothing, so the letters its attempt could not draw are not ones a save loses.
      if (err instanceof HistoryStepError && err.documentIntact)
        forgetDroppedChars(
          getDroppedBase14Chars()
            .filter((ch) => !droppedBefore.has(ch))
            .join(""),
        );
      this.recoverFromBrokenStep(err);
      return;
    }
    let reformatted = false;
    try {
      reformatted = this.syncParagraphFormats();
    } catch (err) {
      this.recoverFromBrokenStep(err);
      return;
    }
    if (before && !reformatted)
      noteRepaintArea(this.doc, cmd, before, fromRevision);
    this.resnapshot();
    this.patch({ dirty: this.isDirty() });
    this.schedulePositionRefresh();
    const undrawn = takeUndrawnScriptText();
    if (undrawn) {
      const redraw = this.redrawOnceScriptFontsLoad(cmd, undrawn);
      this.pendingRedraws.add(redraw);
      void redraw.finally(() => this.pendingRedraws.delete(redraw));
    }
  }

  private syncParagraphFormats(): boolean {
    const doc = this.doc;
    if (!doc) return false;
    let synced = false;
    for (const page of doc.loadedPages()) {
      if (page.paragraphFormats.size === 0) continue;
      if (!SyncParagraphFormatCommand.needed(doc, page.index)) continue;
      this.history.attachToLast(
        new SyncParagraphFormatCommand({
          pageIndex: page.index,
          followsKey: this.history.lastKey,
        }),
        doc,
      );
      synced = true;
    }
    return synced;
  }

  private async redrawOnceScriptFontsLoad(
    cmd: Command,
    undrawn: string,
  ): Promise<void> {
    const doc = this.doc;
    await loadScriptScanFaces(scanScriptsOf(undrawn)).catch(() => undefined);
    if (this.doc !== doc || !doc || this.state.loading) return;
    const drawable = [...undrawn]
      .filter((ch) => /\S/.test(ch) && scriptFacesCover(ch))
      .join("");
    if (!drawable) return;
    try {
      if (!this.history.replayFrom(cmd, doc)) return;
    } catch (err) {
      this.recoverFromBrokenStep(err);
      return;
    }
    forgetDroppedChars(drawable);
    this.resnapshot();
    this.patch({ dirty: this.isDirty() });
  }

  private schedulePositionRefresh(): void {
    if (typeof window === "undefined") return;
    if (this.positionRefreshTimer !== null) {
      window.clearTimeout(this.positionRefreshTimer);
    }
    // Debounced, but never starved. Re-clearing the timer on every keystroke
    // meant a continuous burst postponed this indefinitely, and until it runs
    // the overlay has no measured pen positions for the new text - so it lays
    // it out on the BROWSER's advances and the caret walks off the glyphs the
    // page is actually showing, about a pixel per character, snapping back
    // only when the user pauses. A full recapture of every loaded page costs
    // single-digit milliseconds, so a burst can afford one every so often.
    const since = Date.now() - this.lastPositionRefreshAt;
    const delay = Math.min(
      POSITION_REFRESH_MS,
      Math.max(0, POSITION_REFRESH_MAX_STALL_MS - since),
    );
    this.positionRefreshTimer = window.setTimeout(() => {
      this.positionRefreshTimer = null;
      this.lastPositionRefreshAt = Date.now();
      const doc = this.doc;
      if (!doc) return;
      const changedByPage = new Map<number, Set<TextRun>>();
      for (const page of doc.loadedPages()) {
        try {
          // Positions only. `PdfiumModelSync.resyncPage` re-reads the whole
          // page and would give identity-preserved RUNS too, but it re-runs
          // grouping, font registration and the annotation walk on every tick
          // for no gain while only positions may safely be adopted mid-edit.
          const changed = PdfiumTextReader.recapturePositions(doc, page);
          if (changed.size > 0) changedByPage.set(page.index, changed);
        } catch {
          continue;
        }
      }
      if (changedByPage.size > 0) this.refreshRunSnapshots(changedByPage);
    }, delay);
  }

  /**
   * Run `runId` with the engine's pen positions for its current text, read
   * now rather than at the debounced refresh. Re-reads every glyph on the
   * page, so it is for the keystroke that needs a letter's real advance, not
   * for every keystroke. Null when the run or the read is unavailable.
   */
  measureRun(pageIndex: number, runId: string): TextRunSnapshot | null {
    const doc = this.doc;
    if (!doc) return null;
    const page = doc.page(pageIndex);
    let changed: Set<TextRun>;
    try {
      changed = PdfiumTextReader.recapturePositions(doc, page);
    } catch {
      return null;
    }
    if (changed.size > 0)
      this.refreshRunSnapshots(new Map([[pageIndex, changed]]));
    return page.findRun(runId)?.snapshot() ?? null;
  }

  // Re-read one page's geometry from the engine immediately, keeping run ids.
  // The debounced refresh above calls the same thing; this is the un-debounced
  // entry point for callers that need it now (and for measuring its cost).
  resyncPage(pageIndex: number): ModelSyncResult | null {
    const doc = this.doc;
    if (!doc) return null;
    try {
      return PdfiumModelSync.resyncPage(
        doc,
        doc.page(pageIndex),
        this.groupingMode,
      );
    } catch {
      return null;
    }
  }

  // Publish fresh snapshots ONLY for runs whose positions moved. Re-snapshotting
  // every run made the periodic tick re-render every overlay on every page per
  // keystroke; reusing identities lets React skip the untouched ones.
  private refreshRunSnapshots(changedByPage: Map<number, Set<TextRun>>): void {
    const doc = this.doc;
    if (!doc) return;
    this.patch({
      pages: this.state.pages.map((p) => {
        const changed = changedByPage.get(p.pageIndex);
        if (!changed || changed.size === 0) return p;
        const live = doc.page(p.pageIndex);
        const prevById = new Map(p.runs.map((s) => [s.id, s]));
        return {
          ...p,
          runs: live.runs.map((r) =>
            changed.has(r)
              ? r.snapshot()
              : (prevById.get(r.id) ?? r.snapshot()),
          ),
        };
      }),
    });
  }

  get canUndo(): boolean {
    return this.history.canUndo;
  }

  settleRedraws(): Promise<void> {
    return Promise.all(this.pendingRedraws).then(() => undefined);
  }

  get canRedo(): boolean {
    return this.history.canRedo;
  }

  undo(): void {
    const doc = this.historyDoc;
    if (!doc) return;
    if (!this.history.canUndo) return;
    try {
      this.history.undo(doc);
    } catch (err) {
      this.recoverFromBrokenStep(err);
      return;
    }
    this.resnapshot();
    this.dropVanishedFromSelection();
    this.patch({ dirty: this.isDirty() });
  }

  redo(): void {
    const doc = this.historyDoc;
    if (!doc) return;
    if (!this.history.canRedo) return;
    try {
      this.history.redo(doc);
    } catch (err) {
      this.recoverFromBrokenStep(err);
      return;
    }
    this.resnapshot();
    this.dropVanishedFromSelection();
    this.patch({ dirty: this.isDirty() });
  }

  // Undoing an insert removes what it added, often while still selected; a
  // selection naming objects that no longer exist keeps the selection tools
  // up over nothing.
  private dropVanishedFromSelection(): void {
    const pages = this.state.pages;
    const runs = new Set(pages.flatMap((p) => p.runs.map((r) => r.id)));
    const images = new Set(pages.flatMap((p) => p.images.map((i) => i.id)));
    const shapes = new Set(pages.flatMap((p) => p.shapes.map((s) => s.id)));
    const sel = this.selection.value;
    const runIds = sel.runIds.filter((id) => runs.has(id));
    const imageIds = sel.imageIds.filter((id) => images.has(id));
    const shapeIds = sel.shapeIds.filter((id) => shapes.has(id));
    if (
      runIds.length === sel.runIds.length &&
      imageIds.length === sel.imageIds.length &&
      shapeIds.length === sel.shapeIds.length
    ) {
      return;
    }
    const runsKept = runIds.length === sel.runIds.length;
    this.selection.set({
      ...sel,
      runIds,
      imageIds,
      shapeIds,
      caret: runsKept ? sel.caret : null,
      textRange: runsKept ? sel.textRange : null,
    });
  }

  // A half-applied command leaves the run model describing objects that no
  private recoverFromBrokenStep(err?: unknown): void {
    const doc = this.doc;
    if (!doc) return;
    const reason = err instanceof HistoryStepError ? err.cause : err;
    const message = reason instanceof Error ? reason.message : null;
    if (err instanceof HistoryStepError && err.documentIntact) {
      this.resnapshot();
      this.patch({
        dirty: this.isDirty(),
        error: message ?? this.state.error,
      });
      return;
    }
    carryFormats(doc, captureFormats(doc));
    this.repopulateAllPages(doc, this.state.groupingMode);
    // Rebuilt runs get fresh ids, so no existing history entry can apply.
    this.history.clear();
    this.savedTop = null;
    this.bakedDirty = true;
    this.selection.clear();
    this.resnapshot();
    this.patch({ dirty: true, error: message ?? this.state.error });
  }

  /** Drop every page's run model and read it back from the document. */
  private repopulateAllPages(doc: EditorDocument, mode: GroupingMode): void {
    for (const page of doc.loadedPages()) {
      if (!page.loaded) continue;
      page.flushGenerate(doc.module);
      page.loaded = false;
      page.setRuns([]);
      page.setImages([]);
      page.tables = [];
      page.setShapes([]);
      page.forgetParagraphFormats();
      PdfiumTextReader.populate(doc, page, mode);
    }
  }

  /** Revert every edit in history; document returns to its load state. */
  resetAll(): void {
    if (!this.doc) return;
    this.history.undoAll(this.doc);
    this.resnapshot();
    this.patch({ dirty: this.isDirty() });
  }

  /** Re-read the model into a fresh page-snapshot array and publish it. */
  resnapshot(): void {
    if (!this.doc) return;
    const doc = this.doc;
    const documentLanguage = doc.documentLanguage();
    if (documentLanguage !== this.state.documentLanguage) {
      this.patch({ documentLanguage });
    }
    const languagesInUse = doc.languagesInUse();
    if (languagesInUse.join() !== this.state.languagesInUse.join()) {
      this.patch({ languagesInUse });
    }
    const conformanceClaim = doc.conformanceClaim();
    if (conformanceClaim !== this.state.conformanceClaim) {
      this.patch({ conformanceClaim });
    }
    const markedTagged = doc.markedTagged();
    if (markedTagged !== this.state.markedTagged) {
      this.patch({ markedTagged });
    }
    const documentTitle = doc.documentTitle();
    const documentTitleComplete = doc.documentTitleComplete();
    if (
      documentTitle !== this.state.documentTitle ||
      documentTitleComplete !== this.state.documentTitleComplete
    ) {
      this.patch({ documentTitle, documentTitleComplete });
    }
    const tabOrderFollowsStructure = doc.tabOrderFollowsStructure();
    if (tabOrderFollowsStructure !== this.state.tabOrderFollowsStructure) {
      this.patch({ tabOrderFollowsStructure });
    }
    if (this.state.pages.length === 0) return;
    const order = doc.displayOrder();
    const published = new Map(this.state.pages.map((p) => [p.pageIndex, p]));
    let changed =
      order.length !== this.state.pages.length ||
      order.some((index, at) => this.state.pages[at].pageIndex !== index);
    const pages: PageSnapshot[] = order.map((index) => {
      const live = doc.page(index);
      const p = published.get(index);
      if (p && live.revision === p.revision) return p;
      changed = true;
      return {
        ...p,
        pageIndex: index,
        width: live.width,
        height: live.height,
        display: live.display.toData(),
        dirty: live.dirty,
        revision: live.revision,
        runs: live.runs.map((r) => r.snapshot()),
        images: live.images.map((img) => img.snapshot()),
        tables: live.tables
          .filter((tbl) => tbl.editing)
          .map((tbl) => tbl.snapshot()),
        rules: live.rules,
        shapes: live.shapes.map((shape) => shape.snapshot()),
        annotations: live.loaded ? live.annotations : p?.annotations,
      };
    });
    if (!changed) return;
    this.patch({ pages, pageCount: pages.length });
  }

  // Push a fresh page snapshot list into the store - called by the React loader
  // once `PdfiumTextReader` finishes for a page.
  publishPages(pages: PageSnapshot[]): void {
    this.patch({ pages });
    // A page whose artifact kinds were read after its snapshot was taken.
    this.resnapshot();
  }

  /** Document-level dirty bit. */
  private isDirty(): boolean {
    if (!this.doc) return false;
    return this.bakedDirty || this.history.peekUndo() !== this.savedTop;
  }

  private patch(partial: Partial<EditorViewState>): void {
    this.state = { ...this.state, ...partial };
    this.notify();
  }

  private notify(): void {
    // Snapshot listeners before iterating.
    const snapshot = Array.from(this.listeners);
    for (const l of snapshot) {
      try {
        l(this.state);
      } catch {
        /* one listener throwing must not stop the rest */
      }
    }
  }

  private disposeDocumentIfAny(): void {
    if (this.doc) {
      try {
        this.doc.dispose();
      } catch {
        /* best-effort */
      }
      this.doc = null;
    }
  }

  dispose(): void {
    this.loadToken++;
    this.disposeDocumentIfAny();
    this.listeners.clear();
    this.stopWatchingAborts();
  }
}

function noteRepaintArea(
  doc: EditorDocument,
  cmd: Command,
  before: PageRepaintArea,
  fromRevision: number,
): void {
  const after = cmd.repaintArea?.(doc);
  if (!after || after.pageIndex !== before.pageIndex) return;
  const page = doc.page(after.pageIndex);
  if (page.revision === fromRevision) return;
  page.noteRepaintArea(
    fromRevision,
    page.revision,
    unionRect(before.area, after.area),
  );
}
