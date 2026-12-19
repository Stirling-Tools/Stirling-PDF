import type { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import { liftRunToPage } from "@editor/tools/pdfTextEditor/commands/liftFromForm";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { collectMemberPtrs } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import { transformObject } from "@editor/tools/pdfTextEditor/util/objectTransform";
import {
  setScanOverride,
  type ScanOverride,
} from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { shiftRememberedEdge } from "@editor/tools/pdfTextEditor/commands/paddedAlignment";

/** Translate a text run by (dx, dy) in PDF page-space points. */
export class MoveTextRunCommand implements Command {
  readonly type = "move-text-run";
  private readonly pageIndex: number;
  readonly runId: string;
  private readonly dx: number;
  readonly dy: number;
  private appliedPtrs: number[];
  /** Set when the run was scanned text, moved by redrawing it. */
  private scanPrev: ScanOverride | null = null;
  // Separate from appliedPtrs: an emptied run has no objects to move but still keeps the edge its next text ends on.
  private edgeShifted = false;

  constructor(opts: {
    pageIndex: number;
    runId: string;
    dx: number;
    dy: number;
  }) {
    this.pageIndex = opts.pageIndex;
    this.runId = opts.runId;
    this.dx = opts.dx;
    this.dy = opts.dy;
    this.appliedPtrs = [];
  }

  apply(doc: EditorDocument): void {
    const page = doc.page(this.pageIndex);
    const run = page.findRun(this.runId);
    if (!run) return;
    liftRunToPage(doc, page, run);
    shiftRememberedEdge(page, run, this.dx);
    this.edgeShifted = true;
    // Scanned words are pixels: cover them where they were, draw them anew.
    const scanPrev = setScanOverride(doc, page, run, (o) => ({
      ...o,
      dx: o.dx + this.dx,
      dy: o.dy + this.dy,
    }));
    if (scanPrev) {
      this.scanPrev = scanPrev;
      this.shiftModel(run, this.dx, this.dy);
      return;
    }
    const m = doc.module;
    const seen = new Set<number>();
    for (const ptr of collectMemberPtrs(run)) {
      if (!ptr || seen.has(ptr)) continue;
      seen.add(ptr);
      try {
        transformObject(m, ptr, 1, 0, 0, 1, this.dx, this.dy);
        this.appliedPtrs.push(ptr);
      } catch {
        /* skip leaks; revert only undoes the ptrs we actually moved */
      }
    }
    this.shiftModel(run, this.dx, this.dy);
    run.dirty = true;
    page.markDirty();
    page.markNeedsGenerate();
  }

  revert(doc: EditorDocument): void {
    if (this.edgeShifted) {
      const page = doc.page(this.pageIndex);
      const run = page.findRun(this.runId);
      if (run) shiftRememberedEdge(page, run, -this.dx);
      this.edgeShifted = false;
    }
    if (this.scanPrev) {
      const page = doc.page(this.pageIndex);
      const run = page.findRun(this.runId);
      if (!run) return;
      const prev = this.scanPrev;
      setScanOverride(doc, page, run, () => prev);
      this.shiftModel(run, -this.dx, -this.dy);
      this.scanPrev = null;
      return;
    }
    if (this.appliedPtrs.length === 0) return;
    const page = doc.page(this.pageIndex);
    const run = page.findRun(this.runId);
    if (!run) return;
    const m = doc.module;
    for (const ptr of this.appliedPtrs) {
      if (!ptr) continue;
      try {
        transformObject(m, ptr, 1, 0, 0, 1, -this.dx, -this.dy);
      } catch {
        /* best-effort */
      }
    }
    this.shiftModel(run, -this.dx, -this.dy);
    run.dirty = true;
    page.markDirty();
    page.markNeedsGenerate();
    this.appliedPtrs = [];
  }

  /** Shift the run's matrix/bounds + per-line + sub-run model by (dx, dy). */
  private shiftModel(run: TextRun, dx: number, dy: number): void {
    run.matrix = { ...run.matrix, e: run.matrix.e + dx, f: run.matrix.f + dy };
    run.bounds = { ...run.bounds, x: run.bounds.x + dx, y: run.bounds.y + dy };
    if (run.paragraphMemberFs.length > 0) {
      run.paragraphMemberFs = run.paragraphMemberFs.map((f) => f + dy);
    }
    if (run.paragraphLineSlots.length > 0) {
      run.paragraphLineSlots = run.paragraphLineSlots.map((s) => ({
        ...s,
        baselineY: s.baselineY + dy,
        matrixE: s.matrixE + dx,
        mergedFromBounds: s.mergedFromBounds.map((b) => ({
          x: b.x + dx,
          right: b.right + dx,
        })),
      }));
    }
    if (run.mergedFromBounds.length > 0) {
      run.mergedFromBounds = run.mergedFromBounds.map((b) => ({
        x: b.x + dx,
        right: b.right + dx,
      }));
    }
  }
}
