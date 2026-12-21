import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import type {
  PdfiumDocument,
  PdfiumFont,
} from "@editor/services/pdfiumDocBuilder";
import { LETTER_PAGE } from "@editor/services/reportPdf/ReportWriter";
import type { SignatureValidationSignature } from "@editor/types/validateSignature";
import { drawSignatureSection } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/SignatureSection";
import { layoutFieldBox } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/FieldBoxSection";
import { ReportPager } from "@editor/hooks/tools/validateSignature/utils/pdfPageHelpers";

interface Drawn {
  page: number;
  y: number;
  kind: "text" | "box" | "line";
  text?: string;
}

/** Records the lowest point of everything drawn, per page; each character is half the size wide. */
function fakeDocument() {
  const drawn: Drawn[] = [];
  let pages = 0;
  const doc = {
    addPage: () => {
      const page = ++pages;
      return {
        drawText: (text: string, options: { y: number }) =>
          drawn.push({ page, y: options.y, kind: "text", text }),
        drawRectangle: (options: { y: number }) =>
          drawn.push({ page, y: options.y, kind: "box" }),
        drawLine: (options: { start: { y: number } }) =>
          drawn.push({ page, y: options.start.y, kind: "line" }),
      };
    },
    getPageCount: () => pages,
    rightToLeft: false,
  };
  return {
    doc: doc as unknown as PdfiumDocument,
    drawn,
    pageCount: () => pages,
  };
}

const font = {
  widthOfTextAtSize: (text: string, size: number) =>
    Array.from(text).length * size * 0.5,
} as unknown as PdfiumFont;

const t = ((key: string, fallback?: string) =>
  fallback ?? key) as unknown as TFunction<"translation">;

const MARGIN_Y = 22;
const BOTTOM_Y = 36;

function signature(
  overrides: Partial<SignatureValidationSignature> = {},
): SignatureValidationSignature {
  return {
    id: "sig-1",
    valid: true,
    chainValid: true,
    trustValid: true,
    notExpired: true,
    signerName: "Signer",
    signatureDate: "2026-01-01T00:00:00Z",
    reason: "Approval",
    location: "Dublin",
    issuerDN: "CN=Issuer",
    subjectDN: "CN=Subject",
    serialNumber: "01",
    validFrom: "2025-01-01T00:00:00Z",
    validUntil: "2027-01-01T00:00:00Z",
    signatureAlgorithm: "SHA256withRSA",
    keySize: 2048,
    version: "3",
    keyUsages: ["digitalSignature"],
    selfSigned: false,
    errorMessage: null,
    padesLevel: "B-LT",
    certifying: false,
    certificationLevel: null,
    certificationViolations: [],
    dssPresent: true,
    offlineEvidenceComplete: true,
    offlineEvidence: [],
    timestampAuthority: null,
    timestampTime: null,
    ...overrides,
  };
}

function draw(sig: SignatureValidationSignature, startY: number) {
  const fake = fakeDocument();
  const pager = new ReportPager(
    {
      doc: fake.doc,
      font,
      fontBold: font,
      marginX: 52,
      marginY: MARGIN_Y,
      contentWidth: LETTER_PAGE.width - 104,
      pageWidth: LETTER_PAGE.width,
      pageHeight: LETTER_PAGE.height,
      title: "report.pdf",
      t,
    },
    BOTTOM_Y,
  );
  pager.cursorY = startY;
  drawSignatureSection({
    pager,
    signature: sig,
    index: 0,
    marginX: 52,
    contentWidth: LETTER_PAGE.width - 104,
    columnGap: 18,
    font,
    fontBold: font,
    t,
    language: "en-US",
  });
  const body = fake.drawn.filter((d) => d.y > MARGIN_Y);
  return { ...fake, body };
}

describe("drawSignatureSection", () => {
  it("keeps a short signature on the page it starts on", () => {
    const { pageCount, body } = draw(signature(), 700);

    expect(pageCount()).toBe(1);
    expect(body.every((d) => d.y >= BOTTOM_Y)).toBe(true);
  });

  it("continues on a new page instead of drawing below the margin", () => {
    const longDn = Array.from(
      { length: 40 },
      (_, i) => `OU=Department number ${i}`,
    ).join(", ");

    const { pageCount, body } = draw(
      signature({ issuerDN: longDn, subjectDN: longDn }),
      400,
    );

    expect(pageCount()).toBeGreaterThan(1);
    expect(body.every((d) => d.y >= BOTTOM_Y)).toBe(true);
  });

  it("continues long notes on a new page", () => {
    const { pageCount, body } = draw(
      signature({ errorMessage: "Failed check. ".repeat(400) }),
      300,
    );

    expect(pageCount()).toBeGreaterThan(1);
    expect(body.every((d) => d.y >= BOTTOM_Y)).toBe(true);
  });

  it("never leaves a heading alone at the foot of a page", () => {
    const hugeDn = Array.from(
      { length: 400 },
      (_, i) => `OU=Department number ${i}`,
    ).join(", ");

    const { drawn } = draw(
      signature({ signerName: hugeDn, issuerDN: hugeDn }),
      400,
    );

    // The first field's label, not any box: the status badge is a box drawn beside the heading.
    for (const [headingText, firstLabel] of [
      ["Signature 1", "SIGNER"],
      ["CERTIFICATE DETAILS", "ISSUER"],
    ]) {
      const heading = drawn.find((d) => d.text === headingText);
      const label = drawn.find((d) => d.text === firstLabel);
      expect(heading).toBeDefined();
      expect(label).toBeDefined();
      expect(label!.page).toBe(heading!.page);
      expect(label!.y).toBeLessThan(heading!.y);
    }
  });
});

describe("layoutFieldBox", () => {
  it("cuts a value taller than the limit short with an ellipsis", () => {
    const content = {
      font,
      fontBold: font,
      width: 200,
      label: "Reason",
      value: "word ".repeat(2000),
      language: "en-US",
    };

    const layout = layoutFieldBox(content, 300);

    expect(layout.height).toBeLessThanOrEqual(300);
    expect(layout.valueLines.at(-1)?.endsWith("…")).toBe(true);
    expect(layoutFieldBox(content).height).toBeGreaterThan(300);
  });
});
