import { describe, expect, it } from "vitest";
import {
  mayHaveOptionalContent,
  readPdfLayers,
} from "@editor/components/viewer/layerUtils";

const bytesOf = (text: string) => new TextEncoder().encode(text).buffer;

describe("PDF optional-content probe", () => {
  it("skips pdf.js for an ordinary PDF without optional content", () => {
    const bytes = bytesOf("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj");
    expect(mayHaveOptionalContent(bytes, bytes.byteLength)).toBe(false);
  });

  it("keeps pdf.js for PDFs with optional-content markers", () => {
    const bytes = bytesOf("%PDF-1.7\n/OCProperties << /OCGs [] >>");
    expect(mayHaveOptionalContent(bytes, bytes.byteLength)).toBe(true);
  });

  it("keeps pdf.js when object streams could hide the catalog entry", () => {
    const bytes = bytesOf("%PDF-1.7\n5 0 obj << /Type /ObjStm >> endobj");
    expect(mayHaveOptionalContent(bytes, bytes.byteLength)).toBe(true);
  });

  it("returns no layers without loading pdf.js for a plain PDF", async () => {
    const file = new Blob(["%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj"], {
      type: "application/pdf",
    });
    await expect(readPdfLayers(file)).resolves.toEqual([]);
  });
});
