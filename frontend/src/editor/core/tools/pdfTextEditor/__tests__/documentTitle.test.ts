import { Blob as NodeBlob } from "node:buffer";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  DocumentTitleError,
  applyDocumentTitle,
  readTitleSettings,
} from "@editor/tools/pdfTextEditor/pdfdoc/passes/documentTitle";
import { setDocumentLanguage } from "@editor/tools/pdfTextEditor/pdfdoc/passes/setDocumentLanguage";
import { decodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";
import { toLatin1 } from "@editor/tools/pdfTextEditor/pdfdoc/bytes";
import {
  buildClassicPdf,
  buildXrefStreamPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

// jsdom's Blob cannot stream, so a compressed stream would not inflate.
beforeAll(() => {
  vi.stubGlobal("Blob", NodeBlob);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const DC = "http://purl.org/dc/elements/1.1/";
const XML = "http://www.w3.org/XML/1998/namespace";
const PDFA_ID = "http://www.aiim.org/pdfa/ns/id/";

const PAGES = [
  { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
  { num: 3, body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>" },
];

function pdf(
  catalogExtra = "",
  extra: { num: number; body: string }[] = [],
  trailerExtra = "",
) {
  return buildClassicPdf(
    [
      { num: 1, body: `<< /Type /Catalog /Pages 2 0 R ${catalogExtra}>>` },
      ...PAGES,
      ...extra,
    ],
    1,
    trailerExtra,
  );
}

function packet(descriptionsXml: string): string {
  return (
    `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${RDF}">` +
    descriptionsXml +
    `</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`
  );
}

interface Written {
  raw: RawPdf;
  infoTitle: string | null;
  info: string;
  rdf: Element;
}

async function written(bytes: Uint8Array): Promise<Written> {
  const raw = (await RawPdf.parse(bytes))!;
  const info = raw.objectBody(raw.infoNum!)!;
  const token = raw.valueSpan(info, "Title")?.text;
  const num = raw.dictRef(raw.objectBody(raw.rootNum)!, "Metadata")!;
  const doc = new DOMParser().parseFromString(
    new TextDecoder().decode((await raw.streamData(num))!),
    "application/xml",
  );
  return {
    raw,
    infoTitle: token ? decodeTextString(token) : null,
    info,
    rdf: doc.getElementsByTagNameNS(RDF, "RDF")[0],
  };
}

function titleEntries(rdf: Element): { lang: string | null; text: string }[] {
  return Array.from(rdf.getElementsByTagNameNS(DC, "title")).flatMap((title) =>
    Array.from(title.getElementsByTagNameNS(RDF, "li")).map((li) => ({
      lang: li.getAttributeNS(XML, "lang"),
      text: li.textContent ?? "",
    })),
  );
}

describe("applyDocumentTitle", () => {
  test("titles a file with no Info dictionary, metadata or viewer preferences", async () => {
    const out = await written(await applyDocumentTitle(pdf(), "Annual report"));
    expect(out.infoTitle).toBe("Annual report");
    expect(titleEntries(out.rdf)).toEqual([
      { lang: "x-default", text: "Annual report" },
    ]);
    expect(await readTitleSettings(out.raw)).toEqual({
      xmpTitle: "Annual report",
      displayed: true,
      writable: true,
    });
  });

  test("keeps the rest of the Info dictionary and the packet, replacing every language of the title", async () => {
    const xml = packet(
      `<rdf:Description rdf:about="" xmlns:dc="${DC}">` +
        `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Old</rdf:li><rdf:li xml:lang="de">Alt</rdf:li></rdf:Alt></dc:title>` +
        `<dc:creator><rdf:Seq><rdf:li>Ann</rdf:li></rdf:Seq></dc:creator>` +
        `</rdf:Description>` +
        `<rdf:Description rdf:about="" xmlns:pdfaid="${PDFA_ID}"><pdfaid:part>2</pdfaid:part></rdf:Description>`,
    );
    const bytes = pdf(
      "/Metadata 4 0 R ",
      [
        { num: 4, body: streamBody("/Type /Metadata /Subtype /XML", xml) },
        { num: 5, body: "<< /Author (Ann) /Title (Old) >>" },
      ],
      " /Info 5 0 R",
    );

    const out = await written(await applyDocumentTitle(bytes, "New"));
    expect(out.raw.infoNum).toBe(5);
    expect(out.infoTitle).toBe("New");
    expect(out.info).toContain("/Author (Ann)");
    expect(titleEntries(out.rdf)).toEqual([{ lang: "x-default", text: "New" }]);
    expect(out.rdf.getElementsByTagNameNS(DC, "creator")).toHaveLength(1);
    expect(out.rdf.getElementsByTagNameNS(PDFA_ID, "part")).toHaveLength(1);
  });

  test("names the Info dictionary in the trailer it appends", async () => {
    const bytes = pdf(
      "",
      [{ num: 5, body: "<< /Author (Ann) >>" }],
      " /Info 5 0 R",
    );
    const src = toLatin1(await applyDocumentTitle(bytes, "New"));
    expect(src.slice(src.lastIndexOf("trailer"))).toContain("/Info 5 0 R");
  });

  test("writes a title PDFDocEncoding cannot hold as UTF-16", async () => {
    const title = "Rapport annuel – 年次";
    const out = await written(await applyDocumentTitle(pdf(), title));
    expect(out.raw.valueSpan(out.info, "Title")?.text).toMatch(/^<FEFF/);
    expect(out.infoTitle).toBe(title);
    expect(titleEntries(out.rdf)[0].text).toBe(title);
  });

  test("turns on DisplayDocTitle in viewer preferences held apart, keeping the rest", async () => {
    const bytes = pdf("/ViewerPreferences 6 0 R ", [
      { num: 6, body: "<< /HideToolbar true /DisplayDocTitle false >>" },
    ]);
    const out = await written(await applyDocumentTitle(bytes, "New"));
    const prefs = out.raw.objectBody(6)!;
    expect(prefs).toContain("/DisplayDocTitle true");
    expect(prefs).toContain("/HideToolbar true");
    expect((await readTitleSettings(out.raw)).displayed).toBe(true);
  });

  test("turns on DisplayDocTitle when the viewer preferences are null", async () => {
    const out = await written(
      await applyDocumentTitle(pdf("/ViewerPreferences null "), "New"),
    );
    expect((await readTitleSettings(out.raw)).displayed).toBe(true);
  });

  test("keeps the title through a later revision", async () => {
    const titled = await applyDocumentTitle(pdf(), "Kept");
    const num = (await RawPdf.parse(titled))!.infoNum;
    const src = toLatin1(await setDocumentLanguage(titled, "en-GB"));
    expect(src.slice(src.lastIndexOf("trailer"))).toContain(`/Info ${num} 0 R`);
  });

  test("titles a cross-reference-stream file", async () => {
    const bytes = buildXrefStreamPdf(
      [{ num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" }, ...PAGES],
      1,
    );
    const out = await written(await applyDocumentTitle(bytes, "Streamed"));
    expect(out.infoTitle).toBe("Streamed");
    expect((await readTitleSettings(out.raw)).displayed).toBe(true);
  });

  test("refuses a file whose metadata it cannot read", async () => {
    const bytes = pdf("/Metadata 4 0 R ", [
      {
        num: 4,
        body: streamBody("/Type /Metadata /Subtype /XML", "not xml <"),
      },
    ]);
    expect(
      (await readTitleSettings((await RawPdf.parse(bytes))!)).writable,
    ).toBe(false);
    await expect(applyDocumentTitle(bytes, "New")).rejects.toBeInstanceOf(
      DocumentTitleError,
    );
  });

  test("refuses an encrypted file", async () => {
    const bytes = pdf(
      "",
      [{ num: 7, body: "<< /Filter /Standard /V 1 /R 2 >>" }],
      " /Encrypt 7 0 R",
    );
    expect(
      (await readTitleSettings((await RawPdf.parse(bytes))!)).writable,
    ).toBe(false);
    await expect(applyDocumentTitle(bytes, "New")).rejects.toBeInstanceOf(
      DocumentTitleError,
    );
  });
});
