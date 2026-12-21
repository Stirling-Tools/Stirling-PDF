import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  addNewPage,
  closeRawDocument,
  copyDocumentInfo,
  getPdfiumModule,
  hasCustomDocumentInfo,
  openRawDocumentSafe,
  readDocumentInfo,
  saveRawDocument,
  writeDocumentInfo,
} from "@editor/services/pdfiumService";

const LABEL = "MSIP_Label_d593f315-c2d3-4de9-9393-7c54d9006cd7_";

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

afterAll(() => vi.unstubAllGlobals());

async function newDocumentBytes(
  entries: Map<string, string>,
): Promise<ArrayBuffer> {
  const m = await getPdfiumModule();
  const docPtr = m.FPDF_CreateNewDocument();
  try {
    await addNewPage(docPtr, 0, 200, 200);
    writeDocumentInfo(m, docPtr, entries);
    return await saveRawDocument(docPtr);
  } finally {
    m.FPDF_CloseDocument(docPtr);
  }
}

async function infoOf(bytes: ArrayBuffer): Promise<Map<string, string>> {
  const m = await getPdfiumModule();
  const docPtr = await openRawDocumentSafe(bytes);
  try {
    return readDocumentInfo(m, docPtr);
  } finally {
    await closeRawDocument(docPtr);
  }
}

describe("document Info copy", () => {
  const labelled = new Map([
    ["Title", "Quarterly report"],
    [`${LABEL}Enabled`, "true"],
    [`${LABEL}Name`, "Confidential"],
    [`${LABEL}Method`, "Standard"],
  ]);

  it("reads back standard and custom entries written to a document", async () => {
    const info = await infoOf(await newDocumentBytes(labelled));
    expect(Object.fromEntries(info)).toMatchObject(
      Object.fromEntries(labelled),
    );
  });

  it("copies every entry into a new document", async () => {
    const m = await getPdfiumModule();
    const srcBytes = await newDocumentBytes(labelled);
    const srcInfo = await infoOf(srcBytes);
    const srcPtr = await openRawDocumentSafe(srcBytes);
    const destPtr = m.FPDF_CreateNewDocument();
    try {
      await addNewPage(destPtr, 0, 200, 200);
      copyDocumentInfo(m, srcPtr, destPtr);
      const saved = await saveRawDocument(destPtr);
      expect(await infoOf(saved)).toEqual(srcInfo);
    } finally {
      m.FPDF_CloseDocument(destPtr);
      await closeRawDocument(srcPtr);
    }
  });

  it("leaves out PDF/X conformance declarations", async () => {
    const info = await infoOf(
      await newDocumentBytes(
        new Map([
          ["GTS_PDFXVersion", "PDF/X-3:2002"],
          ["GTS_PDFXCustomerTag", "Batch 7"],
        ]),
      ),
    );
    expect(info.has("GTS_PDFXVersion")).toBe(false);
    expect(info.get("GTS_PDFXCustomerTag")).toBe("Batch 7");
  });

  it("does not count a PDF/X declaration as custom entries to copy", async () => {
    const m = await getPdfiumModule();
    const ptr = await openRawDocumentSafe(
      await newDocumentBytes(new Map([["GTS_PDFXVersion", "PDF/X-3:2002"]])),
    );
    try {
      expect(hasCustomDocumentInfo(m, ptr)).toBe(false);
    } finally {
      await closeRawDocument(ptr);
    }
  });

  it("tells documents with custom entries from ones without", async () => {
    const m = await getPdfiumModule();
    const plainPtr = await openRawDocumentSafe(
      await newDocumentBytes(new Map([["Title", "Plain"]])),
    );
    try {
      expect(hasCustomDocumentInfo(m, plainPtr)).toBe(false);
    } finally {
      await closeRawDocument(plainPtr);
    }
    const labelledPtr = await openRawDocumentSafe(
      await newDocumentBytes(labelled),
    );
    try {
      expect(hasCustomDocumentInfo(m, labelledPtr)).toBe(true);
    } finally {
      await closeRawDocument(labelledPtr);
    }
  });
});
