import { beforeEach, describe, expect, it, vi } from "vitest";

// PDFium's catalog read answers "any form?" and "any embedded files?" without a
// full parse; when it can, neither check may read the bytes or run pdf-lib, and
// when it can't, both must fall back to the parse they always did.

const getDocumentFacts = vi.hoisted(() => vi.fn());
const getDocumentBytes = vi.hoisted(() => vi.fn());
const load = vi.hoisted(() => vi.fn());

vi.mock("@editor/services/documentFacts", () => ({ getDocumentFacts }));
vi.mock("@editor/services/documentBytesCache", () => ({ getDocumentBytes }));
// The form check's last resort is a main-thread PDFium scan; no WASM here.
vi.mock("@editor/services/pdfiumScanQueue", () => ({
  runPdfiumScan: async () => 0,
}));
vi.mock("@cantoo/pdf-lib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@cantoo/pdf-lib")>();
  return { ...actual, PDFDocument: { ...actual.PDFDocument, load } };
});

const { sourceHasFormFields } =
  await import("@editor/services/documentFormProbe");
const { readPortfolioMembers, readPortfolioMemberBytes } =
  await import("@editor/utils/portfolioMembers");
const { PdfFileReader } = await import("@editor/utils/pdfObjectReader");

const pdf = () =>
  new File(["%PDF-1.7 plain"], `doc-${Math.random()}.pdf`, {
    type: "application/pdf",
  });

beforeEach(() => {
  getDocumentFacts.mockReset();
  getDocumentBytes.mockReset();
  load.mockReset();
  getDocumentBytes.mockImplementation(async (blob: Blob) => blob.arrayBuffer());
  load.mockRejectedValue(new Error("not a real PDF"));
});

describe("form check", () => {
  it("answers from PDFium without reading the bytes", async () => {
    getDocumentFacts.mockResolvedValue({ formType: 0, attachmentCount: 0 });
    await expect(sourceHasFormFields(pdf())).resolves.toBe(false);
    getDocumentFacts.mockResolvedValue({ formType: 1, attachmentCount: 0 });
    await expect(sourceHasFormFields(pdf())).resolves.toBe(true);
    expect(getDocumentBytes).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("falls back to the parse when PDFium has no answer", async () => {
    const open = vi
      .spyOn(PdfFileReader, "open")
      .mockRejectedValue(new Error("unparseable"));
    getDocumentFacts.mockResolvedValue(null);
    await sourceHasFormFields(pdf());
    expect(getDocumentBytes).toHaveBeenCalled();
    expect(open).toHaveBeenCalled();
    open.mockRestore();
  });
});

describe("portfolio check", () => {
  it("skips the parse for a document without embedded files", async () => {
    getDocumentFacts.mockResolvedValue({ formType: 0, attachmentCount: 0 });
    await expect(readPortfolioMembers(pdf())).resolves.toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("parses when the document has embedded files", async () => {
    getDocumentFacts.mockResolvedValue({ formType: 0, attachmentCount: 2 });
    await readPortfolioMembers(pdf());
    expect(load).toHaveBeenCalled();
  });

  it("parses when PDFium has no answer", async () => {
    getDocumentFacts.mockResolvedValue(null);
    await readPortfolioMembers(pdf());
    expect(load).toHaveBeenCalled();
  });

  it("lets go of the last parsed portfolio once a file without embedded files is viewed", async () => {
    const portfolio = pdf();
    await readPortfolioMemberBytes(portfolio, "member.pdf");
    await readPortfolioMemberBytes(portfolio, "member.pdf");
    expect(load).toHaveBeenCalledTimes(1);

    getDocumentFacts.mockResolvedValue({ formType: 0, attachmentCount: 0 });
    await readPortfolioMembers(pdf());
    await readPortfolioMemberBytes(portfolio, "member.pdf");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
