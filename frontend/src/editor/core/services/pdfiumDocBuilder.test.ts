import { describe, expect, it, vi } from "vitest";
import {
  PdfiumDocument,
  StandardFont,
} from "@editor/services/pdfiumDocBuilder";

const pdfium = vi.hoisted(() => ({
  FPDF_CreateNewDocument: vi.fn(() => 1),
  FPDFPage_New: vi.fn(() => 2),
  FPDF_ClosePage: vi.fn(),
  FPDF_CloseDocument: vi.fn(),
}));

vi.mock("@editor/services/pdfiumService", () => ({
  getPdfiumModule: async () => pdfium,
  saveRawDocument: vi.fn(),
}));

describe("StandardFont.assertDrawable", () => {
  it("accepts WinAnsi text, including its typographic punctuation", () => {
    expect(() =>
      StandardFont.assertDrawable("Café – “quoted” €5 • §7.1 ½\n"),
    ).not.toThrow();
  });

  it.each(["฿1,250", "مرحبا", "Отчёт", "报告", "→"])(
    "rejects %s, which Helvetica cannot draw",
    (text) => {
      expect(() => StandardFont.assertDrawable(text)).toThrow(/HarfBuzz/);
    },
  );
});

describe("PdfiumDocument.close", () => {
  it("frees every page and the document once, however often it is called", async () => {
    const doc = await PdfiumDocument.create();
    doc.addPage([612, 792]);
    doc.addPage([612, 792]);

    doc.close();
    doc.close();

    expect(pdfium.FPDF_ClosePage).toHaveBeenCalledTimes(2);
    expect(pdfium.FPDF_CloseDocument).toHaveBeenCalledTimes(1);
  });
});
