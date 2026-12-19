// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { EditTextCommand } from "@editor/tools/pdfTextEditor/commands/EditTextCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import {
  loadFallbackFontInto,
  preloadFallbackFontBytes,
} from "@editor/tools/pdfTextEditor/util/fallbackFont";

/**
 * A Word export embeds one face twice: a WinAnsi simple subset covering the
 * ASCII it used, and an Identity-H CID subset carrying the diacritics. Typing a
 * diacritic into a run drawn in the WinAnsi subset must keep the document's own
 * typeface: the glyph is already in the document, in the CID subset.
 */
const FIXTURE = path.join(
  import.meta.dirname,
  "../../../tests/test-fixtures/dual-variant-subset.pdf",
);
const ASCII_LINE = "Editing this run must fall back cleanly";
const CARON = "\u010d";
const FPDF_PAGEOBJ_TEXT = 1;

const opened: EditorDocument[] = [];

beforeAll(async () => {
  const wasmBytes = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  const notoBytes = await readFile(
    path.join(
      import.meta.dirname,
      "../../../../../../node_modules/@embedpdf/fonts-latin/fonts/NotoSans-Regular.ttf",
    ),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) =>
      String(input).includes("NotoSans-Regular.ttf")
        ? new Response(notoBytes, { status: 200 })
        : new Response(wasmBytes, {
            headers: { "Content-Type": "application/wasm" },
          }),
    ),
  );
});

afterAll(() => vi.unstubAllGlobals());
afterAll(() => {
  for (const doc of opened.splice(0)) doc.dispose();
});

function faceName(doc: EditorDocument, font: number): string {
  const len = doc.module.FPDFFont_GetBaseFontName(font, 0, 0);
  if (len <= 1) return "";
  const buf = doc.module.pdfium.wasmExports.malloc(len);
  try {
    doc.module.FPDFFont_GetBaseFontName(font, buf, len);
    return doc.module.pdfium.UTF8ToString(buf);
  } finally {
    doc.module.pdfium.wasmExports.free(buf);
  }
}

/** A face's design, with the subset tag stripped ("ABCDEE+Calibri" -> "calibri"). */
const design = (face: string): string =>
  face.replace(/^[A-Z]{6}\+/, "").toLowerCase();

/** The page's text as a reader (and a copy/paste) sees it. */
function readBack(doc: EditorDocument): string {
  const m = doc.module;
  const textPage = m.FPDFText_LoadPage(doc.page(0).pagePtr);
  let text = "";
  try {
    for (let i = 0; i < m.FPDFText_CountChars(textPage); i++) {
      const code = m.FPDFText_GetUnicode(textPage, i);
      if (code > 0) text += String.fromCodePoint(code);
    }
  } finally {
    m.FPDFText_ClosePage(textPage);
  }
  return text;
}

/** Every text object on the page, with the face that draws it. */
function textObjects(doc: EditorDocument): { text: string; face: string }[] {
  const m = doc.module;
  const pagePtr = doc.page(0).pagePtr;
  const textPage = m.FPDFText_LoadPage(pagePtr);
  const buffer = m.pdfium.wasmExports.malloc(4096);
  const out: { text: string; face: string }[] = [];
  try {
    for (let i = 0; i < m.FPDFPage_CountObjects(pagePtr); i++) {
      const obj = m.FPDFPage_GetObject(pagePtr, i);
      if (m.FPDFPageObj_GetType(obj) !== FPDF_PAGEOBJ_TEXT) continue;
      m.FPDFTextObj_GetText(obj, textPage, buffer, 4096);
      out.push({
        text: m.pdfium.UTF16ToString(buffer),
        face: faceName(doc, m.FPDFTextObj_GetFont(obj)),
      });
    }
  } finally {
    m.pdfium.wasmExports.free(buffer);
    m.FPDFText_ClosePage(textPage);
  }
  return out;
}

/** The one object that carries `ch` on its own, or null. */
function carrierOf(
  doc: EditorDocument,
  ch: string,
): { text: string; face: string } | null {
  const carriers = textObjects(doc).filter((o) => o.text.trim() === ch);
  return carriers.length === 1 ? carriers[0] : null;
}

async function openFixture(): Promise<EditorDocument> {
  const doc = await EditorDocument.open(
    new Uint8Array(await readFile(FIXTURE)),
  );
  opened.push(doc);
  await preloadFallbackFontBytes();
  loadFallbackFontInto(doc);
  PdfiumTextReader.populate(doc, doc.page(0));
  return doc;
}

test("typing a diacritic the WinAnsi subset lacks draws it in the document's own face", async () => {
  const doc = await openFixture();
  const run = doc.page(0).runs.find((r) => r.text === ASCII_LINE);
  expect(run, "fixture has the WinAnsi run").toBeDefined();
  const runFace = faceName(
    doc,
    doc.module.FPDFTextObj_GetFont(run!.pdfiumObjPtr),
  );

  new EditTextCommand({
    pageIndex: 0,
    runId: run!.id,
    nextText: ASCII_LINE + CARON,
  }).apply(doc);

  expect(doc.page(0).findRun(run!.id)?.text).toBe(ASCII_LINE + CARON);
  const text = readBack(doc);
  // The original report was a wrong character ("ÿ", U+00FF) on screen; the
  // page must carry the typed character, and only it.
  expect(text, "the edited line reads back").toContain(ASCII_LINE + CARON);
  expect(text.includes("\u00ff"), "no U+00FF in the page").toBe(false);
  // The typed character must be drawn by the document's own design, and the
  // fallback face must not paint it at all.
  const carrier = carrierOf(doc, CARON);
  expect(carrier, "the typed diacritic is its own object").not.toBeNull();
  expect(design(carrier!.face)).toBe(design(runFace));
  expect(
    textObjects(doc).filter(
      (o) => o.text.includes(CARON) && o.face.includes("Noto"),
    ),
    "no fallback face draws the diacritic",
  ).toEqual([]);
});

test("typing a diacritic inside a word keeps the word in the document's faces", async () => {
  const doc = await openFixture();
  const run = doc.page(0).runs.find((r) => r.text === ASCII_LINE);
  const runFace = faceName(
    doc,
    doc.module.FPDFTextObj_GetFont(run!.pdfiumObjPtr),
  );
  const typed = "Editi\u010dng this run must fall back cleanly";

  new EditTextCommand({ pageIndex: 0, runId: run!.id, nextText: typed }).apply(
    doc,
  );

  expect(doc.page(0).findRun(run!.id)?.text).toBe(typed);
  expect(readBack(doc), "the edited line reads back").toContain(typed);
  const carrier = carrierOf(doc, CARON);
  expect(
    carrier,
    `the typed diacritic is its own object: ${JSON.stringify(textObjects(doc))}`,
  ).not.toBeNull();
  expect(design(carrier!.face)).toBe(design(runFace));
  // The layout rewrites the piece; its ASCII must stay in the run's own face
  // rather than following the diacritic into a substitute.
  expect(
    textObjects(doc).filter((o) => o.face.includes("Noto")),
    "the rewritten piece uses no fallback face",
  ).toEqual([]);
});

test("a diacritic typed after a space keeps the document's face", async () => {
  // A leading space leaves the insert with no neighbouring word to borrow a
  // face from; the run's own face still has to be the reference.
  const doc = await openFixture();
  const run = doc.page(0).runs.find((r) => r.text === ASCII_LINE);
  const runFace = faceName(
    doc,
    doc.module.FPDFTextObj_GetFont(run!.pdfiumObjPtr),
  );
  const typed = `${ASCII_LINE} ${CARON}`;

  new EditTextCommand({ pageIndex: 0, runId: run!.id, nextText: typed }).apply(
    doc,
  );

  expect(doc.page(0).findRun(run!.id)?.text).toBe(typed);
  expect(readBack(doc), "the edited line reads back").toContain(typed);
  const carrier = carrierOf(doc, CARON);
  expect(carrier, "the typed diacritic is its own object").not.toBeNull();
  expect(design(carrier!.face)).toBe(design(runFace));
  expect(
    textObjects(doc).filter((o) => o.face.includes("Noto")),
    "the rewritten tail uses no fallback face",
  ).toEqual([]);
});

test("typing ASCII into the same run keeps the run's own face", async () => {
  const doc = await openFixture();
  const run = doc.page(0).runs.find((r) => r.text === ASCII_LINE);
  const face = faceName(doc, doc.module.FPDFTextObj_GetFont(run!.pdfiumObjPtr));

  new EditTextCommand({
    pageIndex: 0,
    runId: run!.id,
    nextText: ASCII_LINE + "s",
  }).apply(doc);

  expect(doc.page(0).findRun(run!.id)?.text).toBe(ASCII_LINE + "s");
  // Still the run's face: an encodable insert must not be sent through the
  // page-face search.
  const appended = textObjects(doc).filter((o) => o.text.trim() === "s");
  expect(appended.length).toBe(1);
  expect(design(appended[0].face)).toBe(design(face));
  expect(
    textObjects(doc).filter((o) => o.face.includes("Noto")),
    "no fallback face on the page",
  ).toEqual([]);
});
