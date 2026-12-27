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
  newTextFill,
  newTextFontWarning,
  newTextStyle,
  rememberNewTextFamily,
  rememberNewTextFill,
  rememberNewTextSize,
} from "@editor/tools/pdfTextEditor/util/newTextStyle";
import {
  familyOf,
  isDocumentFontId,
} from "@editor/tools/pdfTextEditor/util/fontFamily";
import {
  buildClassicPdf,
  embeddedFontPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";
import { FONT_DIR } from "@editor/tools/pdfTextEditor/__tests__/scanFixtures";

const SAMPLE = path.join(
  import.meta.dirname,
  "../../../tests/test-fixtures/paragraph-sample.pdf",
);
const HEADING = "Heading in a bigger size";
const FIXTURES = path.join(import.meta.dirname, "../../../tests/test-fixtures");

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

async function openEmbedded() {
  return open(
    embeddedFontPdf(
      new Uint8Array(
        await readFile(path.join(FONT_DIR, "LiberationSerif-Regular.ttf")),
      ),
      "LiberationSerif",
    ),
  );
}

test("new text starts in the font and size of the page's body text", async () => {
  const doc = await openEmbedded();
  const page = doc.page(0);
  const body = page.runs.find((run) => run.text.startsWith("Body"))!;

  expect(isDocumentFontId(body.fontId)).toBe(true);
  expect(newTextStyle(doc, page)).toEqual({
    family: body.fontId,
    size: 11,
    familyPicked: false,
  });
});

test("a body font the PDF does not embed gives new text the standard font it names", async () => {
  // PDFium draws it with a stand-in that new text cannot be written in.
  const doc = await open();
  const page = doc.page(0);
  const body = page.runs.find((run) => run.text !== HEADING)!;

  expect(isDocumentFontId(body.fontId)).toBe(true);
  expect(newTextStyle(doc, page)).toEqual({
    family: "Helvetica",
    size: Math.round(body.fontSize * 2) / 2,
    familyPicked: false,
  });
});

test("a subset font, read from the body or picked, gives new text the family its missing letters are drawn in", async () => {
  // LM Roman 12, embedded as a subset: typing into it draws most letters in a stand-in.
  const doc = await open(
    new Uint8Array(await readFile(path.join(FIXTURES, "mushroom-life.pdf"))),
  );
  const page = doc.page(0);
  const body = bodyTextStyle(doc, page)!;
  const bodyRun = page.runs.find(
    (run) => Math.round(run.fontSize * 2) / 2 === body.size,
  )!;
  rememberNewTextFamily(doc, bodyRun.fontId);

  expect(isDocumentFontId(bodyRun.fontId)).toBe(true);
  expect(body.family).toBe("Times-Roman");
  expect(newTextStyle(doc, page).family).toBe("Times-Roman");
});

// Body text in a Type 3 font of two drawn shapes, under a short Helvetica label.
function type3BodyPdf(): Uint8Array {
  const square = "10 0 0 0 10 10 d1\n0 0 10 10 re f\n";
  const triangle = "10 0 0 0 10 10 d1\n0 0 m 10 0 l 5 10 l f\n";
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
          "/Resources << /Font << /T3 5 0 R /F1 9 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "BT /F1 8 Tf 72 720 Td (Label) Tj ET\n" +
            "BT /T3 10 Tf 72 700 Td (abababababababababab) Tj ET\n",
        ),
      },
      {
        num: 5,
        body:
          "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 10 10] " +
          "/FontMatrix [0.1 0 0 0.1 0 0] /CharProcs 6 0 R " +
          "/Encoding << /Type /Encoding /Differences [97 /square 98 /tri] >> " +
          "/FirstChar 97 /LastChar 98 /Widths [10 10] /Resources << >> >>",
      },
      { num: 6, body: "<< /square 7 0 R /tri 8 0 R >>" },
      { num: 7, body: streamBody("", square) },
      { num: 8, body: streamBody("", triangle) },
      {
        num: 9,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
    ],
    1,
  );
}

test("a Type 3 body font gives new text a standard family in the body's size", async () => {
  const doc = await open(type3BodyPdf());
  const style = newTextStyle(doc, doc.page(0));

  expect(isDocumentFontId(style.family)).toBe(false);
  expect(style.size).toBe(10);
});

test("the font a new box was given warns only when the user picked it and it was refused", () => {
  expect(newTextFontWarning("noGlyphs", true)).toBe("noGlyphs");
  expect(newTextFontWarning("closestMatch", true)).toBeNull();
  expect(newTextFontWarning(null, true)).toBeNull();
  expect(newTextFontWarning("noGlyphs", false)).toBeNull();
});

test("the body font is counted from the objects that draw the text, not the run's first font", async () => {
  const doc = await open();
  const page = doc.page(0);
  const body = page.runs.find((run) => run.text !== HEADING)!;
  // A grouped line keeps its first object's font, which a bold lead-in would set.
  body.fontId = "pdf:1:Lead-in Bold";

  expect(newTextStyle(doc, page).family).toBe("Helvetica");
});

test("a page with no text falls back to the standard style", async () => {
  const doc = await open();
  const page = doc.page(0);
  page.setRuns([]);

  expect(bodyTextStyle(doc, page)).toBeNull();
  expect(newTextStyle(doc, page)).toEqual({
    ...FALLBACK_NEW_TEXT_STYLE,
    familyPicked: false,
  });
});

test("what the user picked wins, in that document only", async () => {
  const doc = await open();
  const other = await open();
  rememberNewTextFamily(doc, "Courier");
  rememberNewTextSize(doc, 9);

  expect(newTextStyle(doc, doc.page(0))).toEqual({
    family: "Courier",
    size: 9,
    familyPicked: true,
  });
  expect(newTextStyle(other, other.page(0))).toEqual({
    ...bodyTextStyle(other, other.page(0)),
    familyPicked: false,
  });
});

test("new text is black until a colour is picked, then in that colour in that document only", async () => {
  const doc = await open();
  const other = await open();
  expect(newTextFill(doc)).toEqual({ r: 0, g: 0, b: 0, a: 255 });

  rememberNewTextFill(doc, { r: 204, g: 0, b: 0, a: 128 });

  expect(newTextFill(doc)).toEqual({ r: 204, g: 0, b: 0, a: 255 });
  expect(newTextFill(other)).toEqual({ r: 0, g: 0, b: 0, a: 255 });
});

test("a picked font the PDF embeds is dropped on a page that does not draw with it", async () => {
  const doc = await openEmbedded();
  const page = doc.page(0);
  const body = page.runs.find((run) => run.text.startsWith("Body"))!;
  rememberNewTextFamily(doc, body.fontId);
  rememberNewTextSize(doc, 20);
  expect(newTextStyle(doc, page).family).toBe(body.fontId);

  page.setRuns(page.runs.filter((run) => run !== body));

  expect(newTextStyle(doc, page)).toEqual({
    family: "Helvetica",
    size: 20,
    familyPicked: false,
  });
});

test("a picked font the PDF does not embed holds on a page that does not draw with it", async () => {
  const doc = await open(nestedFormBodyPdf());
  const page = doc.page(0);
  const { fontId } = page.runs[0];
  rememberNewTextFamily(doc, fontId);
  page.setRuns([]);

  expect(isDocumentFontId(fontId)).toBe(true);
  expect(newTextStyle(doc, page).family).toBe("Courier");
});

test("inserted text is drawn in the family, size and colour it was given", async () => {
  const doc = await open();
  const insert = new InsertTextCommand({
    pageIndex: 0,
    x: 60,
    y: 60,
    text: "New text",
    family: "Times-Roman",
    fontSize: 18,
    fill: { r: 204, g: 0, b: 0, a: 255 },
  });
  insert.apply(doc);

  const run = doc.page(0).findRun(insert.insertedRunId!)!;
  expect(run.fontId).toBe("base14:Times-Roman");
  expect(run.fontSize).toBe(18);
  expect(run.fill).toEqual({ r: 204, g: 0, b: 0, a: 255 });

  const saved = await open(
    new Uint8Array(await (await exportToBlob(doc)).arrayBuffer()),
  );
  const reread = saved.page(0).runs.find((r) => r.text.includes("New text"))!;
  expect(reread.fontSize).toBeCloseTo(18, 0);
  expect(reread.fill).toEqual({ r: 204, g: 0, b: 0, a: 255 });
  // A standard font is written without embedding it, so PDFium draws it with a
  // stand-in ("Chrom Serif OTF") that must not become the font's name.
  expect(familyOf(reread.fontId)).toBe("Times-Roman");
});

// 4pt text drawn by a form at 1.5x, itself drawn by the page at 2x: 12pt on the page.
function nestedFormBodyPdf(): Uint8Array {
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
          "/Resources << /XObject << /Fm0 7 0 R >> >> >>",
      },
      { num: 4, body: streamBody("", "q 2 0 0 2 72 500 cm /Fm0 Do Q\n") },
      {
        num: 5,
        body: streamBody(
          "/Type /XObject /Subtype /Form /BBox [0 0 200 100] " +
            "/Resources << /Font << /F1 6 0 R >> >>",
          "BT /F1 4 Tf 0 40 Td (Body text drawn inside a scaled form) Tj " +
            "0 -6 Td (and a second line of the same body text) Tj ET\n",
        ),
      },
      {
        num: 6,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
      },
      {
        num: 7,
        body: streamBody(
          "/Type /XObject /Subtype /Form /BBox [0 0 300 150] " +
            "/Resources << /XObject << /Fm1 5 0 R >> >>",
          "q 1.5 0 0 1.5 0 0 cm /Fm1 Do Q\n",
        ),
      },
    ],
    1,
  );
}

test("text inside scaled forms is measured at its size on the page", async () => {
  const doc = await open(nestedFormBodyPdf());
  expect(bodyTextStyle(doc, doc.page(0))?.size).toBe(12);
});

// 4pt text in a form the page draws at 3x, then page-level 12pt text: both 12pt on the page, grouped as one paragraph.
function mixedContainerBodyPdf(): Uint8Array {
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
          "/Resources << /Font << /F1 6 0 R >> /XObject << /Fm0 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "q 3 0 0 3 72 500 cm /Fm0 Do Q\n" +
            "BT /F1 12 Tf 72 486 Td (and a much longer second line of the same body text, drawn on the page) Tj ET\n",
        ),
      },
      {
        num: 5,
        body: streamBody(
          "/Type /XObject /Subtype /Form /BBox [0 0 200 100] " +
            "/Resources << /Font << /F1 6 0 R >> >>",
          "BT /F1 4 Tf 0 0 Td (Body text in a form) Tj ET\n",
        ),
      },
      {
        num: 6,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
      },
    ],
    1,
  );
}

test("a paragraph drawn partly inside a scaled form is measured at its size on the page", async () => {
  const doc = await open(mixedContainerBodyPdf());
  const page = doc.page(0);
  const mixed = page.runs.find((run) => run.text.includes("second line"))!;

  expect(new Set(mixed.paragraphMemberContainers).size).toBeGreaterThan(1);
  expect(bodyTextStyle(doc, page)?.size).toBe(12);
});
