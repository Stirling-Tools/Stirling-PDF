// @vitest-environment node
import { describe, expect, test } from "vitest";
import {
  editorStores,
  servePdfiumWasm,
} from "@editor/tools/pdfTextEditor/__tests__/editorStores";
import { EditTextCommand } from "@editor/tools/pdfTextEditor/commands/EditTextCommand";
import { MoveTextRunCommand } from "@editor/tools/pdfTextEditor/commands/MoveTextRunCommand";
import { collectMemberPtrs } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import { readPageGlyphs } from "@editor/tools/pdfTextEditor/pdfium/drawnGlyphs";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

// space-padded-sample.pdf: amounts right-aligned on x=264 by leading spaces in
// the same text object, as report generators write them.
servePdfiumWasm();
const { fixture, storeWith } = editorStores();

const COLUMN_RIGHT = 264;

function inkSpan(store: EditorStore, runId: string) {
  const doc = store.document!;
  const page = doc.page(0);
  const run = page.findRun(runId)!;
  const textPage = doc.module.FPDFText_LoadPage(page.pagePtr);
  const glyphs = readPageGlyphs(doc.module, textPage)!;
  doc.module.FPDFText_ClosePage(textPage);
  let left = Infinity;
  let right = -Infinity;
  for (const ptr of collectMemberPtrs(run))
    for (const glyph of glyphs.byObject.get(ptr) ?? []) {
      if (glyph.text.trim() === "") continue;
      left = Math.min(left, glyph.left);
      right = Math.max(right, glyph.right);
    }
  return { left, right };
}

function runWith(store: EditorStore, text: string) {
  const run = store.document!.page(0).runs.find((r) => r.text.includes(text));
  if (!run) throw new Error(`no run holding ${text}`);
  return run.id;
}

function type(store: EditorStore, runId: string, nextText: string) {
  store.dispatch(new EditTextCommand({ pageIndex: 0, runId, nextText }));
}

describe("editing a space-padded, right-aligned amount", () => {
  test("keeps a shorter amount on the column's right edge", async () => {
    const store = await fixture("space-padded-sample.pdf");
    const id = runWith(store, "12,345,678");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
    type(store, id, "2,345,678");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
  });

  test("grows a longer amount leftwards", async () => {
    const store = await fixture("space-padded-sample.pdf");
    const id = runWith(store, "804,321");
    const before = inkSpan(store, id);
    type(store, id, "1,804,321");
    const after = inkSpan(store, id);
    expect(after.right).toBeCloseTo(COLUMN_RIGHT, 0);
    expect(after.left).toBeLessThan(before.left);
  });

  test("stays on the edge through a second edit, undo and redo", async () => {
    const store = await fixture("space-padded-sample.pdf");
    const id = runWith(store, "3,141,592");
    type(store, id, "141,592");
    type(store, id, "13,141,592");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
    store.undo();
    expect(store.document!.page(0).findRun(id)!.text).toContain("3,141,592");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
    store.redo();
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
  });

  test("leaves a left-aligned label where it starts", async () => {
    const store = await fixture("space-padded-sample.pdf");
    const id = runWith(store, "Current Amount");
    const before = inkSpan(store, id);
    type(store, id, "Current Amt");
    expect(inkSpan(store, id).left).toBeCloseTo(before.left, 0);
  });
});

// space-padded-kerned-sample.pdf: the same column drawn as payslip exports draw
// it, one kerned TJ string per character. PDFium's text page drops the padding,
// so only the object's box shows that the amount starts far left of its ink.
describe("editing a kerned, space-padded amount", () => {
  const KERNED_RIGHT = 300;

  // The YTD amount, right of the current-month one that repeats its text.
  function ytdRun(store: EditorStore, text: string) {
    const runs = store
      .document!.page(0)
      .runs.filter((r) => r.text.includes(text));
    return runs.reduce((a, b) => (b.bounds.x > a.bounds.x ? b : a)).id;
  }

  test("keeps the edited amount on the column's right edge", async () => {
    const store = await fixture("space-padded-kerned-sample.pdf");
    const id = ytdRun(store, "12,345,678");
    expect(inkSpan(store, id).right).toBeCloseTo(KERNED_RIGHT, 0);
    type(store, id, "7,500,000");
    expect(inkSpan(store, id).right).toBeCloseTo(KERNED_RIGHT, 0);
  });

  test("grows a longer amount leftwards from the edge", async () => {
    const store = await fixture("space-padded-kerned-sample.pdf");
    const id = ytdRun(store, "804,321");
    const before = inkSpan(store, id);
    type(store, id, "1,804,321");
    const after = inkSpan(store, id);
    expect(after.right).toBeCloseTo(KERNED_RIGHT, 0);
    expect(after.left).toBeLessThan(before.left);
    expect(before.left - after.left).toBeLessThan(15);
  });

  test("stays on the edge through a second edit, undo and redo", async () => {
    const store = await fixture("space-padded-kerned-sample.pdf");
    const id = ytdRun(store, "3,141,592");
    type(store, id, "13,141,592");
    type(store, id, "9");
    expect(inkSpan(store, id).right).toBeCloseTo(KERNED_RIGHT, 0);
    store.undo();
    expect(inkSpan(store, id).right).toBeCloseTo(KERNED_RIGHT, 0);
    store.undo();
    expect(store.document!.page(0).findRun(id)!.text).toContain("3,141,592");
    expect(inkSpan(store, id).right).toBeCloseTo(KERNED_RIGHT, 0);
    store.redo();
    store.redo();
    expect(inkSpan(store, id).right).toBeCloseTo(KERNED_RIGHT, 0);
  });
});

describe("keeping a right-aligned amount's edge across later edits", () => {
  test("after the page is regrouped by line", async () => {
    const store = await fixture("space-padded-sample.pdf");
    type(store, runWith(store, "12,345,678"), "2,345,678");
    store.setGroupingMode("line");
    const id = runWith(store, "2,345,678");
    type(store, id, "345,678");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
  });

  test("after an edit that empties the amount", async () => {
    const store = await fixture("space-padded-sample.pdf");
    const id = runWith(store, "12,345,678");
    type(store, id, "9");
    type(store, id, "");
    type(store, id, "99");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
  });

  test("after the emptied amount is moved, and back after undoing the move", async () => {
    const store = await fixture("space-padded-sample.pdf");
    const id = runWith(store, "12,345,678");
    type(store, id, "9");
    type(store, id, "");
    store.dispatch(
      new MoveTextRunCommand({ pageIndex: 0, runId: id, dx: 20, dy: 0 }),
    );
    type(store, id, "99");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT + 20, 0);
    store.undo();
    store.undo();
    type(store, id, "99");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT, 0);
  });

  test("after the amount is moved and the page regrouped by line", async () => {
    const store = await fixture("space-padded-sample.pdf");
    const first = runWith(store, "12,345,678");
    type(store, first, "2,345,678");
    store.dispatch(
      new MoveTextRunCommand({ pageIndex: 0, runId: first, dx: 20, dy: 0 }),
    );
    store.setGroupingMode("line");
    const id = runWith(store, "2,345,678");
    type(store, id, "345,678");
    expect(inkSpan(store, id).right).toBeCloseTo(COLUMN_RIGHT + 20, 0);
  });
});

// A form drawn 200pt right of the page origin: its objects' own boxes sit in
// the form's space, the drawn glyphs in the page's.
function translatedFormLabelPdf(): Uint8Array {
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
          "/Resources << /XObject << /Fm1 5 0 R >> >> >>",
      },
      { num: 4, body: streamBody("", "q 1 0 0 1 200 600 cm /Fm1 Do Q\n") },
      {
        num: 5,
        body: streamBody(
          "/Type /XObject /Subtype /Form /BBox [0 0 400 100] " +
            "/Resources << /Font << /F1 6 0 R >> >>",
          "BT /F1 10 Tf 10 50 Td (Department label) Tj ET\n",
        ),
      },
      {
        num: 6,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
    ],
    1,
  );
}

test("leaves a left-aligned label in a translated form where it starts", async () => {
  const store = await storeWith(translatedFormLabelPdf());
  const id = runWith(store, "Department");
  const before = inkSpan(store, id);
  type(store, id, "Dept");
  expect(inkSpan(store, id).left).toBeCloseTo(before.left, 0);
});
