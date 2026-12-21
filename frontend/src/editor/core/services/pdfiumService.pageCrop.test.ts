import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PDFArray, PDFDocument, PDFName, PDFNumber } from "@cantoo/pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  closeDocAndFreeBuffer,
  getPdfiumModule,
  openRawDocumentSafe,
  saveRawDocument,
  setPageCrop,
} from "@editor/services/pdfiumService";

beforeAll(async () => {
  const wasm = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(wasm, { headers: { "Content-Type": "application/wasm" } }),
    ),
  );
});

afterAll(() => vi.unstubAllGlobals());

const box = (doc: PDFDocument, values: number[]) =>
  doc.context.obj(values.map((value) => PDFNumber.of(value)));

async function cropFirstPage(bytes: Uint8Array): Promise<number[]> {
  const pdfium = await getPdfiumModule();
  const docPtr = await openRawDocumentSafe(bytes);
  let saved: ArrayBuffer;
  try {
    await setPageCrop(docPtr, 0, { x: 0, y: 0, width: 0.5, height: 0.5 });
    saved = await saveRawDocument(docPtr);
  } finally {
    closeDocAndFreeBuffer(pdfium, docPtr);
  }
  const doc = await PDFDocument.load(saved);
  const cropBox = doc.getPage(0).node.get(PDFName.of("CropBox"));
  if (!(cropBox instanceof PDFArray)) throw new Error("no crop box written");
  return cropBox
    .asArray()
    .map((value) => Math.round((value as PDFNumber).asNumber()));
}

describe("setPageCrop", () => {
  it("measures from a MediaBox the page inherits from its page tree", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 600]);
    page.node.delete(PDFName.of("MediaBox"));
    doc.catalog.Pages().set(PDFName.of("MediaBox"), box(doc, [0, 0, 400, 600]));

    expect(await cropFirstPage(await doc.save())).toEqual([0, 300, 200, 600]);
  });

  it("measures from the part of the CropBox that lies on the MediaBox", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 600]);
    page.node.set(PDFName.of("CropBox"), box(doc, [-100, -100, 500, 700]));

    expect(await cropFirstPage(await doc.save())).toEqual([0, 300, 200, 600]);
  });
});
