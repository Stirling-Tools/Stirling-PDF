import { describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import { PdfiumDocument } from "@editor/services/pdfiumDocBuilder";
import { createReportPdf } from "@editor/hooks/tools/validateSignature/signatureReportPdf";

const unsupported = new Error("Helvetica cannot draw this text");

vi.mock("@editor/services/reportPdf/reportFonts", () => {
  const font = {
    widthOfTextAtSize: () => {
      throw unsupported;
    },
  };
  return { loadReportFonts: async () => ({ regular: font, bold: font }) };
});

const t = ((key: string, fallback?: string) =>
  fallback ?? key) as unknown as TFunction<"translation">;

describe("createReportPdf", () => {
  it("frees the PDFium document when drawing the report throws", async () => {
    const close = vi.fn();
    const page = {
      drawText: vi.fn(),
      drawRectangle: vi.fn(),
      drawLine: vi.fn(),
    };
    vi.spyOn(PdfiumDocument, "create").mockResolvedValue({
      addPage: () => page,
      getPageCount: () => 1,
      rightToLeft: false,
      close,
    } as unknown as PdfiumDocument);

    await expect(
      createReportPdf(
        [{ fileId: "f", fileName: "报告.pdf", signatures: [] }],
        t,
        "en-US",
      ),
    ).rejects.toBe(unsupported);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
