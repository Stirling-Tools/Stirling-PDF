// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  StandardFonts,
} from "@cantoo/pdf-lib";
import { TagPageContentCommand } from "@editor/tools/pdfTextEditor/commands/TagPageContentCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { toLatin1 } from "@editor/tools/pdfTextEditor/pdfdoc/bytes";
import { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";

const opened: EditorDocument[] = [];

/**
 * A page of text with one signature field, written with a cross-reference
 * stream; `signed` gives the field a signature value.
 */
async function signatureFieldPdf(signed: boolean): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 200]);
  page.drawText("Referral letter", {
    x: 40,
    y: 150,
    size: 14,
    font: await pdf.embedFont(StandardFonts.Helvetica),
  });
  const ctx = pdf.context;
  const value = ctx.register(
    ctx.obj({
      Type: "Sig",
      Filter: "Adobe.PPKLite",
      SubFilter: "adbe.pkcs7.detached",
      ByteRange: [0, 10, 20, 30],
      Contents: PDFHexString.of("3082000100"),
    }),
  );
  const field = ctx.register(
    ctx.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      T: "Signature1",
      Rect: [40, 40, 200, 80],
      P: page.ref,
      ...(signed && { V: value }),
    }),
  );
  page.node.set(PDFName.of("Annots"), ctx.obj([field]));
  pdf.catalog.set(
    PDFName.of("AcroForm"),
    ctx.obj({ Fields: [field], SigFlags: signed ? 3 : 0 }),
  );
  return pdf.save({ useObjectStreams: true });
}

async function autoTagAndSave(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await EditorDocument.open(bytes);
  opened.push(doc);
  PdfiumTextReader.populate(doc, doc.page(0));
  new HistoryStack().execute(new TagPageContentCommand({ pageIndex: 0 }), doc);
  doc.page(0).markNeedsGenerate();
  return new Uint8Array(await (await exportToBlob(doc)).arrayBuffer());
}

function startsWith(saved: Uint8Array, original: Uint8Array): boolean {
  return original.every((byte, i) => saved[i] === byte);
}

/** The dictionaries of the cross-reference streams in `text`. */
function xrefStreamDicts(text: string): string[] {
  return [...text.matchAll(/\d+\s+\d+\s+obj\s*(<<[^]*?>>)\s*stream/g)]
    .map((m) => m[1])
    .filter((dict) => /\/W\s*\[/.test(dict));
}

beforeAll(async () => {
  const wasmPath = createRequire(import.meta.url).resolve(
    "@embedpdf/pdfium/pdfium.wasm",
  );
  const wasmBytes = await readFile(wasmPath);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Promise.resolve(
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
      ),
    ),
  );
});

afterEach(() => {
  while (opened.length) opened.pop()!.dispose();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("saving a file with a signature field", () => {
  test("rewrites the file when nothing has signed the field", async () => {
    const original = await signatureFieldPdf(false);
    const saved = await autoTagAndSave(original);
    expect(startsWith(saved, original)).toBe(false);
    expect(await RawPdf.parse(saved)).not.toBeNull();
  });

  test("appends to a signed file, every cross-reference stream typed and closed", async () => {
    const original = await signatureFieldPdf(true);
    const saved = await autoTagAndSave(original);
    expect(startsWith(saved, original)).toBe(true);

    const appended = toLatin1(saved.subarray(original.length));
    const dicts = xrefStreamDicts(appended);
    expect(dicts.length).toBeGreaterThan(0);
    for (const dict of dicts) expect(dict).toMatch(/\/Type\s*\/XRef/);
    expect(appended).not.toMatch(/endstream\s*(startxref|\d+\s+\d+\s+obj)/);
    expect(await RawPdf.parse(saved)).not.toBeNull();
  });
});
