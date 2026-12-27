import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  addNewPage,
  closeRawDocument,
  combinedDocumentInfo,
  copyDocumentInfo,
  getPdfiumModule,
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

  async function combinedInfoOf(
    sources: Map<string, string>[],
  ): Promise<Map<string, string>> {
    const m = await getPdfiumModule();
    const ptrs: number[] = [];
    try {
      for (const entries of sources) {
        ptrs.push(await openRawDocumentSafe(await newDocumentBytes(entries)));
      }
      return combinedDocumentInfo(m, ptrs);
    } finally {
      for (const ptr of ptrs) await closeRawDocument(ptr);
    }
  }

  it("combines sources that agree on their custom entries", async () => {
    const info = await combinedInfoOf([
      new Map([["Title", "Plain"]]),
      labelled,
      new Map([...labelled, ["Department", "Finance"]]),
    ]);
    expect(info.get("Title")).toBe("Plain");
    expect(info.get(`${LABEL}Name`)).toBe("Confidential");
    expect(info.has("Department")).toBe(false);
  });

  it("drops custom entries the sources disagree on", async () => {
    const info = await combinedInfoOf([
      new Map([[`${LABEL}Name`, "Public"]]),
      new Map([[`${LABEL}Name`, "Confidential"]]),
    ]);
    expect(info.has(`${LABEL}Name`)).toBe(false);
  });
});
