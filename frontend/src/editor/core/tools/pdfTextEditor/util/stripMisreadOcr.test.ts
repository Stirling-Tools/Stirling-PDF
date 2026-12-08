// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { isScanRun } from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { withoutMisreadOcr } from "@editor/tools/pdfTextEditor/util/stripMisreadOcr";
import { buildScan } from "@editor/tools/pdfTextEditor/__tests__/scanFixtures";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@editor/services/apiClient", () => ({ default: { get } }));

class TestImageData {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}

beforeAll(async () => {
  const wasmBytes = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal("ImageData", TestImageData);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
    ),
  );
});

afterAll(() => vi.unstubAllGlobals());

const LINES = [
  "Invoice 4471 for Jane Example is due on 30 June",
  "Please return the signed copy to our Leeds office",
].map((text) => ({ family: "Helvetica", text, size: 12 }));
const SCAN = { dpi: 150, blur: 0.5, noise: 4 };

async function reopen(blob: Blob) {
  const doc = await EditorDocument.open(
    new Uint8Array(await blob.arrayBuffer()),
  );
  const page = doc.page(0);
  PdfiumTextReader.populate(doc, page);
  return { doc, page };
}

describe("sending a page whose OCR missed its scan to OCR again", () => {
  test("drops that page's OCR text, so OCR that skips read pages reads it", async () => {
    const { doc, page } = await buildScan(LINES, { ...SCAN, ocrShift: -14 });
    try {
      expect(page.misreadOcr).toBe(true);
      const sent = await reopen(
        await withoutMisreadOcr(doc, await exportToBlob(doc)),
      );
      try {
        expect(sent.page.runs).toHaveLength(0);
        expect(sent.page.images.length).toBeGreaterThan(0);
      } finally {
        sent.doc.dispose();
      }
    } finally {
      doc.dispose();
    }
  });

  test("sends a document whose OCR sits on its scans as it is", async () => {
    const { doc, page } = await buildScan(LINES, SCAN);
    try {
      expect(page.runs.some(isScanRun)).toBe(true);
      const blob = await exportToBlob(doc);
      expect(await withoutMisreadOcr(doc, blob)).toBe(blob);
    } finally {
      doc.dispose();
    }
  });
});
