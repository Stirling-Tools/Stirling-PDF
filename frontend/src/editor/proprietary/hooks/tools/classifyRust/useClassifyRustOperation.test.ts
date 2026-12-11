import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { classifyInBrowser } from "@editor/hooks/tools/classifyRust/useClassifyRustOperation";
import {
  closeDocAndFreeBuffer,
  getPdfiumModule,
  openRawDocumentSafe,
} from "@editor/services/pdfiumService";
import {
  proprietaryToolsWasmBuilt,
  stubWasmFetch,
} from "@editor/tests/helpers/toolsCoreWasm";

const FIXTURES = path.join(
  import.meta.dirname,
  "../../../../core/tests/test-fixtures/classification",
);

// jsdom has no Blob.arrayBuffer and setupTests stubs it with placeholder bytes,
// so files are read with FileReader and inputs carry their real bytes.
function readBytes(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function fixture(name: string): Promise<File> {
  const bytes = new Uint8Array(await readFile(path.join(FIXTURES, name)));
  const file = new File([bytes], name, { type: "application/pdf" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => bytes.slice().buffer,
  });
  return file;
}

/** The document's StirlingPDFClassification metadata, parsed. */
async function storedVerdict(file: File): Promise<unknown> {
  const m = await getPdfiumModule();
  const exports = m.pdfium.wasmExports as unknown as {
    memory: WebAssembly.Memory;
    malloc(size: number): number;
    free(pointer: number): void;
  };
  const doc = await openRawDocumentSafe(await readBytes(file));
  try {
    const length = m.FPDF_GetMetaText(doc, "StirlingPDFClassification", 0, 0);
    const buffer = exports.malloc(length);
    try {
      m.FPDF_GetMetaText(doc, "StirlingPDFClassification", buffer, length);
      const utf16 = new Uint8Array(exports.memory.buffer, buffer, length - 2);
      return JSON.parse(new TextDecoder("utf-16le").decode(utf16.slice()));
    } finally {
      exports.free(buffer);
    }
  } finally {
    closeDocAndFreeBuffer(m, doc);
  }
}

// Runs the real Rust wasm against the real PDFium build.
describe.skipIf(!proprietaryToolsWasmBuilt)(
  "classifyRust in the browser",
  () => {
    beforeAll(stubWasmFetch);

    afterAll(() => {
      vi.unstubAllGlobals();
    });

    test.each([
      ["classified_invoice.pdf", "invoice"],
      ["classified_nda.pdf", "nda"],
      ["classified_resume.pdf", "resume"],
    ])("labels %s as %s", async (name, label) => {
      const { verdict } = await classifyInBrowser(await fixture(name));

      expect(verdict?.labels[0]).toBe(label);
      expect(verdict?.confidence).toBe("high");
    });

    test("stores the verdict where the rest of the app reads labels", async () => {
      const { file } = await classifyInBrowser(
        await fixture("classified_invoice.pdf"),
      );

      expect(await storedVerdict(file)).toEqual({
        labels: ["invoice"],
        confidence: "high",
        classifier: "rules",
      });
      expect(file.name).toBe("classified_invoice.pdf");
    });

    test("times classifying separately from saving", async () => {
      const run = await classifyInBrowser(await fixture("classified_nda.pdf"));

      expect(run.classifyMs).toBeGreaterThan(0);
      expect(run.withSavingMs).toBeGreaterThan(run.classifyMs);
    });
  },
);
