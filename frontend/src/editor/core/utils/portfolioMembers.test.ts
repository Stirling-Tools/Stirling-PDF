import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PDFDocument, PDFName } from "@cantoo/pdf-lib";

import {
  flattenAcrobatSignPortfolio,
  readPortfolioMemberBytes,
  readPortfolioMembers,
} from "@editor/utils/portfolioMembers";

const EMPTY_PASSWORD_PORTFOLIO = path.join(
  import.meta.dirname,
  "../tests/test-fixtures/portfolio-aes-empty-password.pdf",
);
const ACROBAT_SIGN_PORTFOLIO = path.join(
  import.meta.dirname,
  "../tests/test-fixtures/acrobat-sign-portfolio-aes.pdf",
);
const RESTRICTED_MEMBER = path.join(
  import.meta.dirname,
  "../tests/test-fixtures/portfolio-member-restricted-aes.pdf",
);

const buildPdf = async (options: {
  collection: boolean;
  creator?: string;
  producer?: string;
  members?: { name: string; mimeType: string; body: string | Uint8Array }[];
}): Promise<File> => {
  const doc = await PDFDocument.create();
  doc.addPage();
  if (options.creator) doc.setCreator(options.creator);
  if (options.producer) doc.setProducer(options.producer);
  for (const member of options.members ?? []) {
    const body =
      typeof member.body === "string"
        ? new TextEncoder().encode(member.body)
        : member.body;
    await doc.attach(body, member.name, { mimeType: member.mimeType });
  }
  if (options.collection) {
    doc.catalog.set(PDFName.of("Collection"), doc.context.obj({}));
  }
  const bytes = await doc.save();
  const file = new File([bytes as BlobPart], "portfolio.pdf", {
    type: "application/pdf",
  });
  // setupTests stubs Blob.arrayBuffer with fixed bytes, which no parser can read.
  Object.defineProperty(file, "arrayBuffer", {
    configurable: true,
    writable: true,
    value: async () => bytes.buffer.slice(0),
  });
  return file;
};

const memberPdf = async (...sizes: [number, number][]) => {
  const doc = await PDFDocument.create();
  for (const [width, height] of sizes) doc.addPage([width, height]);
  return doc.save();
};

const pdfMember = (name: string, body: string | Uint8Array) => ({
  name,
  mimeType: name.endsWith(".pdf") ? "application/pdf" : "text/plain",
  body,
});

const fixtureFile = (bytes: Uint8Array, name = "portfolio.pdf") =>
  new File([bytes], name, { type: "application/pdf" });

const pageSizes = async (file: File) => {
  const doc = await PDFDocument.load(await file.arrayBuffer());
  return doc.getPages().map((page) => [page.getWidth(), page.getHeight()]);
};

describe("readPortfolioMembers", () => {
  it("decodes a member's mime type rather than returning the escaped name token", async () => {
    const file = await buildPdf({
      collection: true,
      members: [{ name: "report.log", mimeType: "text/plain", body: "hello" }],
    });

    const members = await readPortfolioMembers(file);

    expect(members).toHaveLength(1);
    expect(members?.[0].mimeType).toBe("text/plain");
  });

  it("lists the members of a portfolio that is encrypted with an empty user password", async () => {
    // An AES-128 portfolio with an empty user password, the way Acrobat Sign
    // ships one. See test-fixtures/README.md for how it was made.
    const bytes = new Uint8Array(await readFile(EMPTY_PASSWORD_PORTFOLIO));
    const file = new File([bytes], "portfolio.pdf", {
      type: "application/pdf",
    });
    Object.defineProperty(file, "arrayBuffer", {
      configurable: true,
      writable: true,
      value: async () => bytes.buffer.slice(0),
    });

    const members = await readPortfolioMembers(file);

    expect(members?.map((member) => member.name)).toEqual([
      "first.txt",
      "second.txt",
    ]);
    expect(await readPortfolioMemberBytes(file, "first.txt")).toEqual(
      new TextEncoder().encode("first member body"),
    );
  });

  it("returns null for a PDF that is not a portfolio", async () => {
    const file = await buildPdf({ collection: false });

    expect(await readPortfolioMembers(file)).toBeNull();
  });

  it("does not keep a non-portfolio's parsed bytes cached", async () => {
    const file = await buildPdf({ collection: false });
    await readPortfolioMembers(file);

    const arrayBuffer = vi.spyOn(file, "arrayBuffer");
    await readPortfolioMemberBytes(file, "anything");

    expect(arrayBuffer).toHaveBeenCalled();
  });

  it("keeps a portfolio cached so reading a member does not reparse it", async () => {
    const file = await buildPdf({
      collection: true,
      members: [{ name: "note.txt", mimeType: "text/plain", body: "hello" }],
    });
    await readPortfolioMembers(file);

    const arrayBuffer = vi.spyOn(file, "arrayBuffer");
    const bytes = await readPortfolioMemberBytes(file, "note.txt");

    expect(new TextDecoder().decode(bytes ?? new Uint8Array())).toBe("hello");
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
});

describe("flattenAcrobatSignPortfolio", () => {
  it("drops the cover and appends the embedded PDFs in order", async () => {
    const agreement = await memberPdf([200, 300], [200, 300]);
    const audit = await memberPdf([220, 400]);
    const file = await buildPdf({
      collection: true,
      creator: "Acrobat Sign",
      producer: "Acrobat Sign",
      members: [
        pdfMember("agreementWithAttachments.pdf", agreement),
        pdfMember("audit.pdf", audit),
        pdfMember("note.txt", "ignored"),
      ],
    });

    const flattened = await flattenAcrobatSignPortfolio(file);

    expect(flattened).toMatchObject({ complete: false });
    expect(await pageSizes(flattened!.file)).toEqual([
      [200, 300],
      [200, 300],
      [220, 400],
    ]);
  });

  it("flattens an encrypted Acrobat Sign portfolio with an encrypted member", async () => {
    const bytes = new Uint8Array(await readFile(ACROBAT_SIGN_PORTFOLIO));
    const flattened = await flattenAcrobatSignPortfolio(fixtureFile(bytes));

    expect(flattened).toMatchObject({ complete: true, encrypted: true });
    expect(await pageSizes(flattened!.file)).toEqual([
      [200, 300],
      [200, 300],
      [220, 400],
    ]);
  });

  it("intersects the permissions of included members", async () => {
    const agreement = await memberPdf([200, 300]);
    const restricted = new Uint8Array(await readFile(RESTRICTED_MEMBER));
    const file = await buildPdf({
      collection: true,
      creator: "Acrobat Sign",
      producer: "Acrobat Sign",
      members: [
        pdfMember("agreementWithAttachments.pdf", agreement),
        pdfMember("audit.pdf", restricted),
      ],
    });

    const flattened = await flattenAcrobatSignPortfolio(file);

    expect(flattened).toMatchObject({ complete: true, encrypted: true });
    expect(flattened!.permissions & 4).toBe(0);
    expect(flattened!.permissions & 16).toBe(0);
    expect(flattened!.permissions & 2048).toBe(0);
  });

  it("leaves other portfolios for the portfolio panel", async () => {
    const member = await memberPdf([200, 300]);
    const file = await buildPdf({
      collection: true,
      creator: "Someone else",
      producer: "Someone else",
      members: [pdfMember("file.pdf", member)],
    });

    expect(await flattenAcrobatSignPortfolio(file)).toBeNull();
  });

  it("caches a completed preview and aborts cleanly", async () => {
    const bytes = new Uint8Array(await readFile(ACROBAT_SIGN_PORTFOLIO));
    const file = fixtureFile(bytes);
    const first = await flattenAcrobatSignPortfolio(file);
    expect(first).not.toBeNull();
    expect(await flattenAcrobatSignPortfolio(file)).toBe(first);

    const abortedFile = fixtureFile(bytes, "aborted.pdf");
    const controller = new AbortController();
    controller.abort();
    await expect(
      flattenAcrobatSignPortfolio(abortedFile, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await flattenAcrobatSignPortfolio(abortedFile)).not.toBeNull();
  });

  it("falls back when the preview budget is exceeded", async () => {
    const large = await memberPdf(
      ...Array.from({ length: 1001 }, (): [number, number] => [200, 300]),
    );
    const file = await buildPdf({
      collection: true,
      creator: "Acrobat Sign",
      producer: "Acrobat Sign",
      members: [pdfMember("agreementWithAttachments.pdf", large)],
    });

    expect(await flattenAcrobatSignPortfolio(file)).toBeNull();
  });

  it("does not classify non-PDF agreement attachments as Acrobat Sign", async () => {
    const audit = await memberPdf([200, 300]);
    const file = await buildPdf({
      collection: true,
      creator: "Someone else",
      producer: "Someone else",
      members: [
        pdfMember("agreement.txt", "terms"),
        pdfMember("audit.pdf", audit),
      ],
    });

    expect(await flattenAcrobatSignPortfolio(file)).toBeNull();
  });
});
