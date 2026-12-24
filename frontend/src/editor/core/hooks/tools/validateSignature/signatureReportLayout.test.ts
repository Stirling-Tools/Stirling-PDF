import { afterEach, describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import { PdfiumDocument } from "@editor/services/pdfiumDocBuilder";
import { createReportPdf } from "@editor/hooks/tools/validateSignature/signatureReportPdf";
import type {
  SignatureValidationReportEntry,
  SignatureValidationSignature,
} from "@editor/types/validateSignature";

// Every character is half the font size wide.
vi.mock("@editor/services/reportPdf/reportFonts", () => {
  const font = {
    widthOfTextAtSize: (text: string, size: number) =>
      Array.from(text).length * size * 0.5,
  };
  return { loadReportFonts: async () => ({ regular: font, bold: font }) };
});

const t = ((
  key: string,
  fallback?: string | { defaultValue?: string; level?: string },
  options?: { count?: number },
) =>
  typeof fallback === "object"
    ? (fallback.defaultValue ?? key).replace("{{level}}", fallback.level ?? "")
    : (fallback ?? key).replace(
        "{{count}}",
        String(options?.count),
      )) as unknown as TFunction<"translation">;

const FOOTER_TOP = 36;
const PAGE_WIDTH = 612;

interface Text {
  page: number;
  text: string;
  x: number;
  y: number;
  size: number;
}

const signature = (
  id: string,
  overrides: Partial<SignatureValidationSignature> = {},
) =>
  ({
    id,
    valid: true,
    chainValid: true,
    trustValid: true,
    notExpired: true,
    signerName: `Signer ${id}`,
    signatureDate: "2026-01-01T00:00:00Z",
    reason: "",
    location: "",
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
    padesLevel: "B-B",
    certifying: false,
    certificationLevel: null,
    certificationViolations: [],
    dssPresent: false,
    offlineEvidenceComplete: false,
    offlineEvidence: [],
    timestampAuthority: null,
    timestampTime: null,
    ...overrides,
  }) as SignatureValidationSignature;

const detailed = (id: string) =>
  signature(id, {
    chainValid: false,
    trustValid: false,
    notExpired: false,
    certifying: true,
    certificationLevel: 1,
    certificationViolations: ["signatures"],
    reason: "Approved",
    location: "Dublin",
  });

const entry = (
  fileName: string,
  signatures: SignatureValidationSignature[],
  error: string | null = null,
) =>
  ({
    fileId: fileName,
    fileName,
    signatures,
    error,
    fileSize: 1000,
    createdAtLabel: "1 Jan 2026",
  }) as SignatureValidationReportEntry;

async function render(entries: SignatureValidationReportEntry[]) {
  const texts: Text[] = [];
  let pages = 0;
  vi.spyOn(PdfiumDocument, "create").mockResolvedValue({
    addPage: () => {
      const page = ++pages;
      return {
        drawText: (
          text: string,
          { x, y, size }: { x: number; y: number; size: number },
        ) => texts.push({ page, text, x, y, size }),
        drawRectangle: () => {},
        drawLine: () => {},
        drawImage: () => {},
      };
    },
    getPageCount: () => pages,
    rightToLeft: false,
    save: async () => new Uint8Array(),
    close: () => {},
  } as unknown as PdfiumDocument);
  await createReportPdf(entries, t, "en-US");
  const body = texts.filter(({ y }) => y > FOOTER_TOP);
  const onPage = (page: number) => body.filter((text) => text.page === page);
  return { pages, body, footers: texts.length - body.length, onPage };
}

const rowsOf = (texts: Text[]) => new Set(texts.map(({ y }) => y)).size;

afterEach(() => vi.restoreAllMocks());

describe("signature report pages", () => {
  it("fits a file with two ordinary signatures on one page", async () => {
    const { pages } = await render([
      entry("a.pdf", [signature("1"), signature("2")]),
    ]);
    expect(pages).toBe(1);
  });

  it("lists files without signatures together instead of one per page", async () => {
    const { pages } = await render([
      entry("a.pdf", []),
      entry("b.pdf", [], "Not a PDF"),
      entry("c.pdf", []),
      entry("d.pdf", []),
    ]);
    expect(pages).toBe(1);
  });

  // Every mix of up to three files with zero to four short or long signatures each.
  it("never leaves a page nearly empty, splits a signature or strands a file name", async () => {
    const files: SignatureValidationSignature[][] = [];
    for (let count = 0; count <= 4; count += 1) {
      for (const make of count === 0 ? [signature] : [signature, detailed]) {
        files.push(Array.from({ length: count }, (_, i) => make(`${i + 1}`)));
      }
    }
    const mixes = [
      ...files.map((a) => [a]),
      ...files.flatMap((a) => files.map((b) => [a, b])),
      ...files.flatMap((a) =>
        files.flatMap((b) => files.map((c) => [a, b, c])),
      ),
    ];
    for (const mix of mixes) {
      const { pages, onPage } = await render(
        mix.map((signatures, i) => entry(`file${i}.pdf`, signatures)),
      );
      const label = mix.map((signatures) => signatures.length).join("+");
      for (let page = 1; page <= pages; page += 1) {
        const texts = onPage(page);
        const text = texts.map((item) => item.text);
        const headings = text.filter((s) => /^Signature \d+$/.test(s)).length;
        const ends = text.filter((s) => s === "Self-Signed").length;
        expect(ends, `${label} page ${page} whole signatures`).toBe(headings);
        const last = text.findLast((s) => /^file\d\.pdf$/.test(s));
        const signed = last && mix[Number(last[4])].length > 0;
        if (signed) {
          expect(
            text.lastIndexOf("Self-Signed"),
            `${label} page ${page} ends under ${last}`,
          ).toBeGreaterThan(text.lastIndexOf(last));
        }
        if (pages > 1 && headings > 0) {
          expect(rowsOf(texts), `${label} page ${page} rows`).toBeGreaterThan(
            9,
          );
        }
      }
    }
  });

  it("does not end on a page holding one unsigned file", async () => {
    for (let count = 1; count <= 20; count += 1) {
      const { pages, onPage } = await render(
        Array.from({ length: count }, (_, i) => entry(`file${i}.pdf`, [])),
      );
      const names = onPage(pages).filter(({ text }) => /^file/.test(text));
      if (count > 1) expect(names.length, `${count} files`).toBeGreaterThan(1);
    }
  });

  it("splits only a signature too long for a page, keeping rows on both sides", async () => {
    const { pages, body, onPage } = await render([
      entry("a.pdf", [
        signature("1", { errorMessage: "Failed check. ".repeat(900) }),
      ]),
    ]);
    expect(pages).toBeGreaterThan(1);
    expect(body.every(({ y }) => y >= FOOTER_TOP)).toBe(true);
    for (let page = 1; page <= pages; page += 1) {
      expect(rowsOf(onPage(page)), `page ${page}`).toBeGreaterThan(3);
    }
  });

  it("cuts a value longer than a page and keeps a long file name inside the margin", async () => {
    const huge = Array.from({ length: 900 }, (_, i) => `OU=Unit ${i}`).join(
      ", ",
    );
    const { body } = await render([
      entry(`${"long-name-".repeat(30)}.pdf`, [
        signature("1", { issuerDN: huge }),
        signature("2"),
        signature("3"),
      ]),
    ]);
    expect(body.some(({ text }) => text.endsWith("…"))).toBe(true);
    for (const { text, x, size } of body) {
      expect(x + text.length * size * 0.5, text).toBeLessThanOrEqual(
        PAGE_WIDTH,
      );
    }
  });
});
