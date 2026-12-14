// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { InsertTextCommand } from "@editor/tools/pdfTextEditor/commands/InsertTextCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  bodyTextStyle,
  FALLBACK_NEW_TEXT_STYLE,
  newTextStyle,
  rememberNewTextFamily,
  rememberNewTextSize,
} from "@editor/tools/pdfTextEditor/util/newTextStyle";
import {
  familyOf,
  isDocumentFontId,
} from "@editor/tools/pdfTextEditor/util/fontFamily";

const SAMPLE = path.join(
  import.meta.dirname,
  "../../../tests/test-fixtures/paragraph-sample.pdf",
);
const HEADING = "Heading in a bigger size";

const opened: EditorDocument[] = [];

beforeAll(async () => {
  const wasm = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      String(url).endsWith(".wasm")
        ? new Response(wasm, {
            headers: { "Content-Type": "application/wasm" },
          })
        : new Response(null, { status: 404 }),
    ),
  );
});

afterEach(() => {
  for (const doc of opened.splice(0)) doc.dispose();
});

afterAll(() => vi.unstubAllGlobals());

async function open(bytes?: Uint8Array) {
  const doc = await EditorDocument.open(
    bytes ?? new Uint8Array(await readFile(SAMPLE)),
  );
  opened.push(doc);
  PdfiumTextReader.populate(doc, doc.page(0));
  return doc;
}

test("new text starts in the font and size of the page's body text", async () => {
  const doc = await open();
  const page = doc.page(0);
  const body = page.runs.find((run) => run.text !== HEADING)!;

  expect(newTextStyle(doc, page)).toEqual({
    family: body.fontId,
    size: Math.round(body.fontSize * 2) / 2,
  });
  expect(isDocumentFontId(body.fontId)).toBe(true);
});

test("the body font is counted from the objects that draw the text, not the run's first font", async () => {
  const doc = await open();
  const page = doc.page(0);
  const body = page.runs.find((run) => run.text !== HEADING)!;
  const drawnIn = body.fontId;
  // A grouped line keeps its first object's font, which a bold lead-in would set.
  body.fontId = "pdf:1:Lead-in Bold";

  expect(newTextStyle(doc, page).family).toBe(drawnIn);
});

test("a page with no text falls back to the standard style", async () => {
  const doc = await open();
  const page = doc.page(0);
  page.setRuns([]);

  expect(bodyTextStyle(doc, page)).toBeNull();
  expect(newTextStyle(doc, page)).toEqual(FALLBACK_NEW_TEXT_STYLE);
});

test("what the user picked wins, in that document only", async () => {
  const doc = await open();
  const other = await open();
  rememberNewTextFamily(doc, "Courier");
  rememberNewTextSize(doc, 9);

  expect(newTextStyle(doc, doc.page(0))).toEqual({
    family: "Courier",
    size: 9,
  });
  expect(newTextStyle(other, other.page(0))).toEqual(
    bodyTextStyle(other, other.page(0)),
  );
});

test("a picked document font is dropped on a page that no longer draws with it", async () => {
  const doc = await open();
  const page = doc.page(0);
  const heading = page.runs.find((run) => run.text === HEADING)!;
  rememberNewTextFamily(doc, heading.fontId);
  rememberNewTextSize(doc, 20);
  page.setRuns(page.runs.filter((run) => run.fontId !== heading.fontId));

  expect(newTextStyle(doc, page)).toEqual({
    family: bodyTextStyle(doc, page)?.family ?? FALLBACK_NEW_TEXT_STYLE.family,
    size: 20,
  });
});

test("inserted text is drawn in the family and size it was given", async () => {
  const doc = await open();
  const insert = new InsertTextCommand({
    pageIndex: 0,
    x: 60,
    y: 60,
    text: "New text",
    family: "Times-Roman",
    fontSize: 18,
  });
  insert.apply(doc);

  const run = doc.page(0).findRun(insert.insertedRunId!)!;
  expect(run.fontId).toBe("base14:Times-Roman");
  expect(run.fontSize).toBe(18);

  const saved = await open(
    new Uint8Array(await (await exportToBlob(doc)).arrayBuffer()),
  );
  const reread = saved.page(0).runs.find((r) => r.text.includes("New text"))!;
  expect(reread.fontSize).toBeCloseTo(18, 0);
  // A standard font is written without embedding it, so PDFium draws it with a
  // stand-in ("Chrom Serif OTF") that must not become the font's name.
  expect(familyOf(reread.fontId)).toBe("Times-Roman");
});
