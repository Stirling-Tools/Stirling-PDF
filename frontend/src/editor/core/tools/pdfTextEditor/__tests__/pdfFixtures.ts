// Hand-assembled PDFs for the raw-PDF tests: small enough to reason about
// byte by byte, where a library fixture would hide the structural variation.
import { fromLatin1 } from "@editor/tools/pdfTextEditor/pdfdoc/bytes";

export interface FixtureObject {
  num: number;
  body: string;
}

/** Build a stream object body with a correct `/Length`. */
export function streamBody(dictInner: string, data: string): string {
  const inner = dictInner.trim();
  const sep = inner.length ? `${inner} ` : "";
  return `<< ${sep}/Length ${data.length} >>\nstream\n${data}\nendstream`;
}

/** Assemble objects into a PDF with a classic cross-reference table. */
export function buildClassicPdf(
  objects: FixtureObject[],
  rootNum: number,
  /** Further trailer entries, such as ` /Info 9 0 R`. */
  trailerExtra = "",
): Uint8Array {
  const sorted = [...objects].sort((a, b) => a.num - b.num);
  let out = "%PDF-1.7\n";
  const offsets = new Map<number, number>();
  for (const obj of sorted) {
    offsets.set(obj.num, out.length);
    out += `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
  }
  const xrefAt = out.length;
  const size = sorted[sorted.length - 1].num + 1;
  out += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let num = 1; num < size; num += 1) {
    const off = offsets.get(num);
    out +=
      off === undefined
        ? "0000000000 65535 f \n"
        : `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${size} /Root ${rootNum} 0 R /ID [<AABB> <AABB>]${trailerExtra} >>\n`;
  out += `startxref\n${xrefAt}\n%%EOF`;
  return fromLatin1(out);
}

/** A page with a paragraph in the whole of `fontFile`, a TrueType font embedded as `baseFont`, under a short Helvetica label. */
export function embeddedFontPdf(
  fontFile: Uint8Array,
  baseFont: string,
): Uint8Array {
  let program = "";
  for (const byte of fontFile) program += String.fromCharCode(byte);
  const widths = new Array(224).fill(500).join(" ");
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
          "/Resources << /Font << /F1 5 0 R /F2 8 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "BT /F2 8 Tf 72 740 Td (Label) Tj ET\n" +
            "BT /F1 11 Tf 72 700 Td (Body text in a font the PDF embeds whole) Tj ET\n",
        ),
      },
      {
        num: 5,
        body:
          `<< /Type /Font /Subtype /TrueType /BaseFont /${baseFont} ` +
          `/Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${widths}] ` +
          "/FontDescriptor 6 0 R >>",
      },
      {
        num: 6,
        body:
          `<< /Type /FontDescriptor /FontName /${baseFont} /Flags 32 ` +
          "/FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 900 " +
          "/Descent -200 /CapHeight 700 /StemV 80 /FontFile2 7 0 R >>",
      },
      { num: 7, body: streamBody(`/Length1 ${program.length}`, program) },
      {
        num: 8,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
    ],
    1,
  );
}

function xrefEntryType(
  num: number,
  offsets: ReadonlyMap<number, number>,
): number {
  if (num === 0) return 0;
  return offsets.has(num) ? 1 : 0;
}

/** Assemble objects into a PDF whose newest xref section is a stream. */
export function buildXrefStreamPdf(
  objects: FixtureObject[],
  rootNum: number,
  /** objNum -> containing ObjStm number, emitted as a type-2 xref row. */
  compressed?: Map<number, number>,
): Uint8Array {
  const sorted = [...objects].sort((a, b) => a.num - b.num);
  let out = "%PDF-1.7\n";
  const offsets = new Map<number, number>();
  for (const obj of sorted) {
    offsets.set(obj.num, out.length);
    out += `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
  }
  const xrefNum = sorted[sorted.length - 1].num + 1;
  const size = xrefNum + 1;
  const xrefAt = out.length;
  offsets.set(xrefNum, xrefAt);
  let rows = "";
  for (let num = 0; num < size; num += 1) {
    const container = compressed?.get(num);
    if (container !== undefined) {
      // Type 2: field 2 is the container number, field 3 the index within it.
      rows += String.fromCharCode(
        2,
        (container >>> 24) & 0xff,
        (container >>> 16) & 0xff,
        (container >>> 8) & 0xff,
        container & 0xff,
        0,
        0,
      );
      continue;
    }
    const off = offsets.get(num) ?? 0;
    const type = xrefEntryType(num, offsets);
    rows += String.fromCharCode(
      type,
      (off >>> 24) & 0xff,
      (off >>> 16) & 0xff,
      (off >>> 8) & 0xff,
      off & 0xff,
      0,
      num === 0 ? 0xff : 0,
    );
  }
  const dict =
    `<< /Type /XRef /W [1 4 2] /Size ${size} /Root ${rootNum} 0 R ` +
    `/ID [<AABB> <AABB>] /Length ${rows.length} >>`;
  out += `${xrefNum} 0 obj\n${dict}\nstream\n${rows}\nendstream\nendobj\n`;
  out += `startxref\n${xrefAt}\n%%EOF`;
  return fromLatin1(out);
}

/** A one-page document whose `/Contents` is a single stream. */
export function singleContentPdf(
  content = "BT /F1 12 Tf (hi) Tj ET",
): Uint8Array {
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
          "/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
      },
      { num: 4, body: streamBody("", content) },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
    ],
    1,
  );
}

/**
 * A one-page tagged document: page 3 drawing `content` with Helvetica as F1,
 * and a Document element (object 8) holding `kids` among `elements`, the
 * ParentTree giving MCID n to the nth of `slots`.
 */
export function taggedPagePdf(
  content: string,
  elements: FixtureObject[],
  kids: readonly number[],
  slots: readonly number[],
): Uint8Array {
  const refs = (nums: readonly number[]) =>
    nums.map((num) => `${num} 0 R`).join(" ");
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 7 0 R >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      { num: 4, body: streamBody("", content) },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 7,
        body: `<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [${refs(slots)}]] >> /ParentTreeNextKey 1 >>`,
      },
      {
        num: 8,
        body: `<< /Type /StructElem /S /Document /P 7 0 R /K [${refs(kids)}] >>`,
      },
      ...elements,
    ],
    1,
  );
}

// One page whose `/Contents` is an array; `tight` omits the separator, the
// shape a naive splice fuses into one token.
export function splitContentPdf(parts: string[], tight = false): Uint8Array {
  const refs = parts.map((_, i) => `${4 + i} 0 R`).join(" ");
  const objects: FixtureObject[] = [
    { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
    { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    {
      num: 3,
      body:
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
        `/Resources << >> /Contents${tight ? "" : " "}[${refs}] >>`,
    },
  ];
  parts.forEach((p, i) =>
    objects.push({ num: 4 + i, body: streamBody("", p) }),
  );
  return buildClassicPdf(objects, 1);
}

/**
 * One page, top to bottom: a formula drawn as two lines with no description
 * (MCIDs 0 and 1, one element), a described formula (MCID 2), and a
 * paragraph (MCID 3).
 */
export function formulasPdf(): Uint8Array {
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 6 0 R /MarkInfo << /Marked true >> >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "/Formula <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (a = b) Tj ET EMC\n" +
            "/Formula <</MCID 1>> BDC BT /F1 12 Tf 72 600 Td (c = d) Tj ET EMC\n" +
            "/Formula <</MCID 2>> BDC BT /F1 12 Tf 72 500 Td (e = f) Tj ET EMC\n" +
            "/P <</MCID 3>> BDC BT /F1 12 Tf 72 400 Td (Where a is) Tj ET EMC\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 6,
        body: "<< /Type /StructTreeRoot /K 7 0 R /ParentTree 11 0 R /ParentTreeNextKey 1 >>",
      },
      {
        num: 7,
        body: "<< /Type /StructElem /S /Document /P 6 0 R /K [8 0 R 9 0 R 10 0 R] >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /Formula /P 7 0 R /Pg 3 0 R /K [0 1] >>",
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /Formula /P 7 0 R /Pg 3 0 R /K 2 /Alt (e equals f) >>",
      },
      {
        num: 10,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 3 >>",
      },
      { num: 11, body: "<< /Nums [0 [8 0 R 8 0 R 9 0 R 10 0 R]] >>" },
    ],
    1,
  );
}

/**
 * Formulas whose text their own element does not mark, over two pages. Page
 * 0, top to bottom: a paragraph whose text is in a NonStruct (MCID 0), the
 * way Chrome tags it; a formula described "x squared equals y" whose text is
 * in a Span (MCID 1); and the start of a formula (MCID 2) that ends on page 1
 * (MCID 0).
 */
export function blockFormulasPdf(): Uint8Array {
  const page = (num: number, contents: number, structParents: number) => ({
    num,
    body:
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contents} 0 R ` +
      `/StructParents ${structParents} /Resources << /Font << /F1 5 0 R >> >> >>`,
  });
  const element = (num: number, s: string, parent: number, rest: string) => ({
    num,
    body: `<< /Type /StructElem /S /${s} /P ${parent} 0 R /Pg 3 0 R ${rest} >>`,
  });
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 6 0 R /MarkInfo << /Marked true >> >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R 15 0 R] /Count 2 >>" },
      page(3, 4, 0),
      {
        num: 4,
        body: streamBody(
          "",
          "/NonStruct <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (Where x is) Tj ET EMC\n" +
            "/Span <</MCID 1>> BDC BT /F1 12 Tf 72 600 Td (x2 = y) Tj ET EMC\n" +
            "/Formula <</MCID 2>> BDC BT /F1 12 Tf 72 500 Td (a + b) Tj ET EMC\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 6,
        body: "<< /Type /StructTreeRoot /K 7 0 R /ParentTree 20 0 R /ParentTreeNextKey 2 >>",
      },
      element(7, "Document", 6, "/K [10 0 R 12 0 R 14 0 R]"),
      element(10, "P", 7, "/K 11 0 R"),
      element(11, "NonStruct", 10, "/K 0"),
      element(12, "Formula", 7, "/K 13 0 R /Alt (x squared equals y)"),
      element(13, "Span", 12, "/K 1"),
      element(14, "Formula", 7, "/K [2 << /Type /MCR /Pg 15 0 R /MCID 0 >>]"),
      page(15, 16, 1),
      {
        num: 16,
        body: streamBody(
          "",
          "/Formula <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (= c) Tj ET EMC\n",
        ),
      },
      {
        num: 20,
        body: "<< /Nums [0 [11 0 R 13 0 R 14 0 R] 1 [14 0 R]] >>",
      },
    ],
    1,
  );
}

/** Object numbers of figureAndTablePdf's elements. */
export const CAPTION_FIXTURE = { figure: 9, table: 12 };

/**
 * A Figure (MCID 0) drawn as a box, a P under it, a P over a one-row Table
 * (MCIDs 3 and 4), then two untagged lines: one under the table, one low on
 * the page. The Figure and Table are objects CAPTION_FIXTURE names.
 */
export function figureAndTablePdf(): Uint8Array {
  const text = (tag: string, mcid: number, y: number, words: string) =>
    `/${tag} <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 7 0 R >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "/Figure <</MCID 0>> BDC 72 600 200 100 re f EMC\n" +
            text("P", 1, 580, "Figure 1. Sales by quarter") +
            text("P", 2, 540, "Table 1. Regions") +
            text("TD", 3, 520, "North") +
            text("TD", 4, 520, "South").replace("72 520", "200 520") +
            "BT /F1 12 Tf 72 490 Td (Source: annual survey) Tj ET\n" +
            "BT /F1 12 Tf 72 100 Td (Our logo) Tj ET\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 7,
        body: "<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [9 0 R 10 0 R 11 0 R 14 0 R 15 0 R]] >> /ParentTreeNextKey 1 >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R 10 0 R 11 0 R 12 0 R] >>",
      },
      {
        num: CAPTION_FIXTURE.figure,
        body: "<< /Type /StructElem /S /Figure /P 8 0 R /Pg 3 0 R /K 0 /Alt (Bar chart) >>",
      },
      {
        num: 10,
        body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K 1 >>",
      },
      {
        num: 11,
        body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K 2 >>",
      },
      {
        num: CAPTION_FIXTURE.table,
        body: "<< /Type /StructElem /S /Table /P 8 0 R /K [13 0 R] >>",
      },
      {
        num: 13,
        body: "<< /Type /StructElem /S /TR /P 12 0 R /K [14 0 R 15 0 R] >>",
      },
      {
        num: 14,
        body: "<< /Type /StructElem /S /TD /P 13 0 R /Pg 3 0 R /K 3 >>",
      },
      {
        num: 15,
        body: "<< /Type /StructElem /S /TD /P 13 0 R /Pg 3 0 R /K 4 >>",
      },
    ],
    1,
  );
}

/** Object numbers of contentsPdf's elements. */
export const CONTENTS_FIXTURE = { document: 8 };

/**
 * A contents page: an H1, three entry Ps (MCIDs 1 to 3), an untagged entry,
 * then a P of body text (MCID 4), all in the Document CONTENTS_FIXTURE
 * names.
 */
export function contentsPdf(): Uint8Array {
  const text = (tag: string, mcid: number, y: number, words: string) =>
    `/${tag} <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
  const element = (num: number, type: string, mcid: number) => ({
    num,
    body: `<< /Type /StructElem /S /${type} /P ${CONTENTS_FIXTURE.document} 0 R /Pg 3 0 R /K ${mcid} >>`,
  });
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 7 0 R >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          text("H1", 0, 720, "Contents") +
            text("P", 1, 690, "Introduction ........ 1") +
            text("P", 2, 670, "Methods ........ 4") +
            text("P", 3, 650, "Results ........ 9") +
            "BT /F1 12 Tf 72 630 Td (Appendix ........ 12) Tj ET\n" +
            text("P", 4, 500, "This report covers the year."),
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 7,
        body: "<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [9 0 R 10 0 R 11 0 R 12 0 R 13 0 R]] >> /ParentTreeNextKey 1 >>",
      },
      {
        num: CONTENTS_FIXTURE.document,
        body: "<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R 10 0 R 11 0 R 12 0 R 13 0 R] >>",
      },
      element(9, "H1", 0),
      element(10, "P", 1),
      element(11, "P", 2),
      element(12, "P", 3),
      element(13, "P", 4),
    ],
    1,
  );
}

/** Object numbers of listPdf's elements. */
export const LIST_FIXTURE = { document: 8, pears: 11 };

/**
 * A list laid out as paragraphs: an H1 (MCID 0), items "1. Apples" and
 * "2. Pears" (MCIDs 1 and 2), an indented "a. Green" and "b. Red" (3 and 4),
 * "3. Plums" (5), an untagged "4. Figs", then a P of body text (6), all in
 * the Document LIST_FIXTURE names. Pears is read in French, the rest in
 * `catalogLang` when given, the catalog's /Lang.
 */
export function listPdf(catalogLang?: string): Uint8Array {
  const lang = catalogLang ? ` /Lang (${catalogLang})` : "";
  const text = (mcid: number, x: number, y: number, words: string) =>
    `/P <</MCID ${mcid}>> BDC BT /F1 12 Tf ${x} ${y} Td (${words}) Tj ET EMC\n`;
  const element = (num: number, type: string, mcid: number, rest = "") => ({
    num,
    body: `<< /Type /StructElem /S /${type} /P ${LIST_FIXTURE.document} 0 R /Pg 3 0 R /K ${mcid}${rest} >>`,
  });
  return buildClassicPdf(
    [
      {
        num: 1,
        body: `<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 7 0 R${lang} >>`,
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "/H1 <</MCID 0>> BDC BT /F1 12 Tf 72 720 Td (Shopping) Tj ET EMC\n" +
            text(1, 72, 690, "1. Apples") +
            text(2, 72, 670, "2. Pears") +
            text(3, 90, 650, "a. Green") +
            text(4, 90, 630, "b. Red") +
            text(5, 72, 610, "3. Plums") +
            "BT /F1 12 Tf 72 590 Td (4. Figs) Tj ET\n" +
            text(6, 72, 500, "That is all."),
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 7,
        body: "<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [9 0 R 10 0 R 11 0 R 12 0 R 13 0 R 14 0 R 15 0 R]] >> /ParentTreeNextKey 1 >>",
      },
      {
        num: LIST_FIXTURE.document,
        body: "<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R 10 0 R 11 0 R 12 0 R 13 0 R 14 0 R 15 0 R] >>",
      },
      element(9, "H1", 0),
      element(10, "P", 1),
      element(LIST_FIXTURE.pears, "P", 2, " /Lang (fr-FR)"),
      element(12, "P", 3),
      element(13, "P", 4),
      element(14, "P", 5),
      element(15, "P", 6),
    ],
    1,
  );
}

/** Object numbers of fileListPdf's elements. */
export const FILE_LIST_FIXTURE = {
  document: 8,
  list: 10,
  apples: 11,
  pears: 14,
  green: 18,
  plums: 19,
  plumsBody: 25,
};

/**
 * A list the file tags under an H1 (MCID 0), then a P (9): "1. Apples" an
 * LI of an Lbl (1) and an LBody (2); "2. Pears" with its LBody holding its
 * text (4) and a nested list of "a. Green" (5, 6); and "3. Plums", whose
 * LBody holds only a P (8).
 */
export function fileListPdf(): Uint8Array {
  const text = (
    tag: string,
    mcid: number,
    x: number,
    y: number,
    words: string,
  ) =>
    `/${tag} <</MCID ${mcid}>> BDC BT /F1 12 Tf ${x} ${y} Td (${words}) Tj ET EMC\n`;
  const element = (
    num: number,
    type: string,
    parent: number,
    kids: string,
  ) => ({
    num,
    body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${kids} >>`,
  });
  const { document, list, apples, pears, green, plums, plumsBody } =
    FILE_LIST_FIXTURE;
  return taggedPagePdf(
    text("H1", 0, 72, 720, "Shopping") +
      text("Lbl", 1, 72, 690, "1.") +
      text("LBody", 2, 90, 690, "Apples") +
      text("Lbl", 3, 72, 670, "2.") +
      text("LBody", 4, 90, 670, "Pears") +
      text("Lbl", 5, 90, 650, "a.") +
      text("LBody", 6, 108, 650, "Green") +
      text("Lbl", 7, 72, 630, "3.") +
      text("P", 8, 90, 630, "Plums") +
      text("P", 9, 72, 500, "That is all."),
    [
      element(9, "H1", document, "0"),
      {
        num: list,
        body: `<< /Type /StructElem /S /L /P ${document} 0 R /A << /O /List /ListNumbering /Decimal >> /K [${apples} 0 R ${pears} 0 R ${plums} 0 R] >>`,
      },
      element(apples, "LI", list, "[12 0 R 13 0 R]"),
      element(12, "Lbl", apples, "1"),
      element(13, "LBody", apples, "2"),
      element(pears, "LI", list, "[15 0 R 16 0 R]"),
      element(15, "Lbl", pears, "3"),
      element(16, "LBody", pears, "[4 17 0 R]"),
      element(17, "L", 16, `[${green} 0 R]`),
      element(green, "LI", 17, "[21 0 R 22 0 R]"),
      element(21, "Lbl", green, "5"),
      element(22, "LBody", green, "6"),
      element(plums, "LI", list, "[23 0 R 24 0 R]"),
      element(23, "Lbl", plums, "7"),
      element(24, "LBody", plums, `[${plumsBody} 0 R]`),
      element(plumsBody, "P", 24, "8"),
      element(20, "P", document, "9"),
    ],
    [9, list, 20],
    [9, 12, 13, 15, 16, 21, 22, 23, plumsBody, 20],
  );
}

/** Bits of a font descriptor's /Flags (ISO 32000-1, table 123). */
export const SERIF = 1 << 1;
export const NONSYMBOLIC = 1 << 5;

/**
 * A one-line page drawn in `baseFont`, which the PDF names but does not embed.
 * Given `flags`, the font has a descriptor declaring them.
 */
export function namedFontPdf(baseFont: string, flags?: number): Uint8Array {
  const descriptor = flags === undefined ? "" : "/FontDescriptor 6 0 R ";
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody("", "BT /F1 12 Tf 72 700 Td (Body text) Tj ET\n"),
      },
      {
        num: 5,
        body: `<< /Type /Font /Subtype /TrueType /BaseFont /${baseFont} ${descriptor}>>`,
      },
      {
        num: 6,
        body:
          `<< /Type /FontDescriptor /FontName /${baseFont} /Flags ${flags ?? 0} ` +
          "/FontBBox [-200 -250 1200 950] /ItalicAngle 0 /Ascent 900 " +
          "/Descent -250 /CapHeight 700 /StemV 80 >>",
      },
    ],
    1,
  );
}
