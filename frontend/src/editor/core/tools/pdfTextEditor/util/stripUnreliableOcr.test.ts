// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { isScanRun } from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { renderLuma } from "@editor/tools/pdfTextEditor/pdfium/BackgroundSampler";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import {
  garbledPages,
  turnedHalfway,
  turnedWithoutOcr,
  withoutUnreliableOcr,
} from "@editor/tools/pdfTextEditor/util/stripUnreliableOcr";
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
        await withoutUnreliableOcr(doc, await exportToBlob(doc)),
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
      expect(await withoutUnreliableOcr(doc, blob)).toBe(blob);
    } finally {
      doc.dispose();
    }
  });
});

const rotationOf = (doc: EditorDocument) =>
  doc.module.FPDFPage_GetRotation(doc.page(0).pagePtr);

// How much darker one half of the page is than the other.
function topHeavy(doc: EditorDocument, page: Page): number {
  const half = page.height / 2;
  const band = (y: number) => {
    const luma = renderLuma(
      doc.module,
      page,
      { x: 0, y, width: page.width, height: half },
      0,
      1,
    );
    if (!luma) throw new Error("page did not render");
    return luma.data.reduce((sum, v) => sum + (255 - v), 0) / luma.data.length;
  };
  return band(0) - band(half);
}

describe("reading a page again upside down", () => {
  test("drops the page's OCR text and turns what it draws, not its /Rotate", async () => {
    const { doc, page } = await buildScan(LINES, SCAN);
    try {
      const sent = await reopen(
        await turnedWithoutOcr(await exportToBlob(doc), [0]),
      );
      try {
        expect(rotationOf(sent.doc)).toBe(0);
        expect(sent.page.runs).toHaveLength(0);
        expect(Math.sign(topHeavy(sent.doc, sent.page))).toBe(
          -Math.sign(topHeavy(doc, page)),
        );
      } finally {
        sent.doc.dispose();
      }
    } finally {
      doc.dispose();
    }
  });

  test("turns a page back with its text, so turning twice changes nothing", async () => {
    const { doc, page } = await buildScan(LINES, SCAN);
    try {
      const blob = await exportToBlob(doc);
      const back = await reopen(
        await turnedHalfway(await turnedHalfway(blob, [0]), [0]),
      );
      try {
        const runs = back.page.runs.filter(isScanRun);
        const before = page.runs.filter(isScanRun);
        expect(runs.map((r) => r.text)).toEqual(before.map((r) => r.text));
        expect(runs[0].matrix.f).toBeCloseTo(before[0].matrix.f, 1);
      } finally {
        back.doc.dispose();
      }
    } finally {
      doc.dispose();
    }
  });

  test("judges which pages' OCR text still reads as garbled", async () => {
    const gibberish = [
      "reqmeides yg eye pessevord stmnyaz epusoxe saul ytoddns",
      "ayy Suypeo INOYPA JOS Taatep aTueyp srauroysny S3ay YPN",
    ];
    const lines = Array.from({ length: 10 }, (_, i) => gibberish[i % 2]).map(
      (text) => ({ family: "Helvetica", text, size: 12 }),
    );
    const garbled = await buildScan(lines, SCAN);
    const clean = await buildScan(LINES, SCAN);
    try {
      expect(await garbledPages(await exportToBlob(garbled.doc), [0])).toEqual([
        0,
      ]);
      expect(await garbledPages(await exportToBlob(clean.doc), [0])).toEqual(
        [],
      );
    } finally {
      garbled.doc.dispose();
      clean.doc.dispose();
    }
  });
});
