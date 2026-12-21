import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PDFArray, PDFDocument, PDFName, PDFNumber } from "@cantoo/pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  clearPageCrop,
  closeDocAndFreeBuffer,
  croppedPageIndices,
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

async function withDocument<T>(
  bytes: Uint8Array,
  use: (docPtr: number) => Promise<T>,
): Promise<T> {
  const pdfium = await getPdfiumModule();
  const docPtr = await openRawDocumentSafe(bytes);
  try {
    return await use(docPtr);
  } finally {
    closeDocAndFreeBuffer(pdfium, docPtr);
  }
}

describe("croppedPageIndices and clearPageCrop", () => {
  async function twoPages() {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]);
    const cropped = doc.addPage([400, 600]);
    cropped.node.set(PDFName.of("CropBox"), box(doc, [50, 50, 350, 550]));
    return doc.save();
  }

  it("finds the pages shown smaller than their MediaBox", async () => {
    const bytes = await twoPages();
    expect(await withDocument(bytes, croppedPageIndices)).toEqual([1]);
  });

  it("does not count a CropBox running past the MediaBox as a crop", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 600]);
    page.node.set(PDFName.of("CropBox"), box(doc, [-100, -100, 500, 700]));
    expect(await withDocument(await doc.save(), croppedPageIndices)).toEqual(
      [],
    );
  });

  it("clears a crop back to the whole page", async () => {
    const bytes = await twoPages();
    const remaining = await withDocument(bytes, async (docPtr) => {
      await clearPageCrop(docPtr, 1);
      return croppedPageIndices(docPtr);
    });
    expect(remaining).toEqual([]);
  });

  describe("with a MediaBox inherited from the page tree", () => {
    async function inheritedMediaBox() {
      const doc = await PDFDocument.create();
      const page = doc.addPage([600, 800]);
      page.node.delete(PDFName.of("MediaBox"));
      doc.catalog
        .Pages()
        .set(PDFName.of("MediaBox"), box(doc, [100, 200, 700, 1000]));
      page.node.set(PDFName.of("CropBox"), box(doc, [200, 300, 600, 900]));
      return doc.save();
    }

    it("finds the cropped page", async () => {
      expect(
        await withDocument(await inheritedMediaBox(), croppedPageIndices),
      ).toEqual([0]);
    });

    it("clears its crop back to the inherited MediaBox", async () => {
      const remaining = await withDocument(
        await inheritedMediaBox(),
        async (docPtr) => {
          await clearPageCrop(docPtr, 0);
          return croppedPageIndices(docPtr);
        },
      );
      expect(remaining).toEqual([]);
    });
  });
});
