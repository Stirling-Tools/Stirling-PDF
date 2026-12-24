import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Mock } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

vi.mock("@editor/services/documentBytesCache", () => ({
  getDocumentBytes: vi.fn(),
}));

vi.mock("@editor/services/pdfiumScanQueue", () => ({
  runPdfiumScan: (task: () => Promise<unknown>) => task(),
}));

vi.mock("@editor/services/documentFormProbe", () => ({
  sourceHasFormFields: vi.fn(async () => false),
}));

vi.mock("@editor/services/pdfiumService", () => ({
  PDF_FORM_FIELD_TYPE: new Proxy({}, { get: (_target, prop) => String(prop) }),
  extractFormFields: vi.fn(async () => []),
  openRawDocumentSafe: vi.fn(async () => 1),
  closeDocAndFreeBuffer: vi.fn(),
  getPdfiumModule: vi.fn(async () => ({
    FPDF_CloseDocument: vi.fn(),
    PDFiumExt_OpenFormFillInfo: vi.fn(() => 1),
    PDFiumExt_InitFormFillEnvironment: vi.fn(() => 0),
  })),
}));

import { allowConsole } from "@editor/tests/failOnConsole";

import { getDocumentBytes } from "@editor/services/documentBytesCache";
import { sourceHasFormFields } from "@editor/services/documentFormProbe";
import { extractFormFields } from "@editor/services/pdfiumService";
import { PdfiumFormProvider } from "@editor/tools/formFill/providers/PdfiumFormProvider";

describe("PdfiumFormProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (sourceHasFormFields as Mock).mockResolvedValue(false);
  });

  it("returns [] and skips extraction when the document has no form", async () => {
    (getDocumentBytes as Mock).mockResolvedValue(new ArrayBuffer(16));

    const provider = new PdfiumFormProvider();
    const fields = await provider.fetchFields(new Blob([]));

    expect(fields).toEqual([]);
    expect(extractFormFields).not.toHaveBeenCalled();
  });

  it("extracts when the probe finds a form the literal scan missed", async () => {
    // qpdf --object-streams=generate hides the catalog, so the byte scan is
    // not proof of absence; the catalog probe is.
    (getDocumentBytes as Mock).mockResolvedValue(new ArrayBuffer(16));
    (sourceHasFormFields as Mock).mockResolvedValue(true);

    const provider = new PdfiumFormProvider();
    await provider.fetchFields(new Blob([]));

    expect(extractFormFields).toHaveBeenCalledTimes(1);
  });

  it("characterizes field mapping: transforms PdfiumFormField into FormField model", async () => {
    const bytes = new TextEncoder().encode("/AcroForm");
    (sourceHasFormFields as Mock).mockResolvedValue(true);
    (getDocumentBytes as Mock).mockResolvedValue(bytes.buffer);
    (extractFormFields as Mock).mockResolvedValue([
      {
        name: "form.text1",
        type: "TEXTFIELD",
        value: "sample text",
        isChecked: false,
        isReadOnly: false,
        isRequired: true,
        flags: 0x1000, // multiline bit
        options: [],
        widgets: [
          { pageIndex: 0, x: 50, y: 100, width: 200, height: 30, fontSize: 12 },
        ],
      },
      {
        name: "form.check1",
        type: "CHECKBOX",
        value: "",
        isChecked: true,
        isReadOnly: true,
        isRequired: false,
        flags: 0,
        options: [],
        widgets: [
          {
            pageIndex: 0,
            x: 50,
            y: 150,
            width: 15,
            height: 15,
            exportValue: "CustomVal",
          },
        ],
      },
      {
        name: "form.empty_no_widgets",
        type: "TEXTFIELD",
        value: "",
        isChecked: false,
        isReadOnly: false,
        isRequired: false,
        flags: 0,
        options: [],
        widgets: [],
      },
    ]);

    const provider = new PdfiumFormProvider();
    const fields = await provider.fetchFields(new Blob([bytes]));

    expect(fields).toHaveLength(2); // empty widgets field filtered out
    expect(fields[0]).toMatchObject({
      name: "form.text1",
      label: "text1",
      type: "text",
      value: "sample text",
      required: true,
      readOnly: false,
      multiline: true,
      widgets: [
        { pageIndex: 0, x: 50, y: 100, width: 200, height: 30, fontSize: 12 },
      ],
    });
    expect(fields[1]).toMatchObject({
      name: "form.check1",
      label: "check1",
      type: "checkbox",
      value: "CustomVal",
      required: false,
      readOnly: true,
      multiline: false,
      widgets: [
        {
          pageIndex: 0,
          x: 50,
          y: 150,
          width: 15,
          height: 15,
          exportValue: "CustomVal",
        },
      ],
    });
  });

  it("returns empty array and does not throw when getDocumentBytes fails", async () => {
    allowConsole.warn(/Failed to extract form fields/);
    (sourceHasFormFields as Mock).mockResolvedValue(true);
    (getDocumentBytes as Mock).mockRejectedValue(new Error("Disk error"));

    const provider = new PdfiumFormProvider();
    const fields = await provider.fetchFields(new Blob([]));
    expect(getDocumentBytes).toHaveBeenCalled();
    expect(fields).toEqual([]);
  });

  it("enriches a dropdown with the AcroForm export/display pairs", async () => {
    const bytes = readFileSync(
      path.join(
        import.meta.dirname,
        "../../../tests/test-fixtures/form-options-sample.pdf",
      ),
    );
    (documentHasFormFields as Mock).mockResolvedValue(true);
    (getDocumentBytes as Mock).mockResolvedValue(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    (extractFormFields as Mock).mockResolvedValue([
      {
        name: "choice_1",
        type: "COMBOBOX",
        value: "one-value",
        isChecked: false,
        isReadOnly: false,
        isRequired: false,
        flags: 0,
        options: [{ label: "PDFium label" }],
        widgets: [
          { pageIndex: 0, x: 48, y: 100, width: 192, height: 20, fontSize: 0 },
        ],
      },
    ]);

    const provider = new PdfiumFormProvider();
    const fields = await provider.fetchFields(new Blob([bytes]));

    expect(fields[0]).toMatchObject({
      name: "choice_1",
      options: ["one-value", "two-value", "plain"],
      displayOptions: ["one-value", "Two Label", "plain"],
    });
  });

  it("enriches a push button with its label and action", async () => {
    const bytes = readFileSync(
      path.join(
        import.meta.dirname,
        "../../../tests/test-fixtures/form-options-sample.pdf",
      ),
    );
    (documentHasFormFields as Mock).mockResolvedValue(true);
    (getDocumentBytes as Mock).mockResolvedValue(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    (extractFormFields as Mock).mockResolvedValue([
      {
        name: "push_uri",
        type: "PUSHBUTTON",
        value: "",
        isChecked: false,
        isReadOnly: false,
        isRequired: false,
        flags: 0,
        options: [],
        widgets: [
          { pageIndex: 0, x: 48, y: 100, width: 192, height: 20, fontSize: 0 },
        ],
      },
    ]);

    const provider = new PdfiumFormProvider();
    const fields = await provider.fetchFields(new Blob([bytes]));

    expect(fields[0]).toMatchObject({
      name: "push_uri",
      buttonLabel: "Ship it",
      buttonAction: { type: "uri", url: "https://example.com/go" },
    });
  });

  it("keeps the pdfium fields when the AcroForm read fails", async () => {
    allowConsole.warn(/Failed to read AcroForm field info/);
    (documentHasFormFields as Mock).mockResolvedValue(true);
    (getDocumentBytes as Mock).mockResolvedValue(new ArrayBuffer(16));
    (extractFormFields as Mock).mockResolvedValue([
      {
        name: "push_uri",
        type: "PUSHBUTTON",
        value: "",
        isChecked: false,
        isReadOnly: false,
        isRequired: false,
        flags: 0,
        options: [],
        widgets: [
          { pageIndex: 0, x: 48, y: 100, width: 192, height: 20, fontSize: 0 },
        ],
      },
    ]);

    const provider = new PdfiumFormProvider();
    const fields = await provider.fetchFields(new Blob([]));

    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ name: "push_uri", buttonLabel: null });
  });
});
