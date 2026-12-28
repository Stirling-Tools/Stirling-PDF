// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { utils, write } from "@e965/xlsx";
import { describe, expect, it } from "vitest";
import {
  FROM_FORMAT_OPTIONS,
  TO_FORMAT_OPTIONS,
} from "@editor/constants/convertConstants";
import { getEndpointName } from "@editor/utils/convertUtils";
import {
  VIEWER_SUPPORTED_EXTENSIONS,
  detectNonPdfFileType,
} from "@editor/utils/fileUtils";
import { toRows } from "@editor/components/viewer/nonpdf/CodeView";
import {
  compareCells,
  detectDelimiter,
  parseCsv,
} from "@editor/components/viewer/nonpdf/csv";
import { indentJson } from "@editor/components/viewer/nonpdf/formatJson";
import { indentXml } from "@editor/components/viewer/nonpdf/formatXml";
import {
  inlineHtmlAssets,
  resolveEntryPath,
} from "@editor/components/viewer/nonpdf/inlineHtmlAssets";
import {
  flattenJson,
  parseJson,
} from "@editor/components/viewer/nonpdf/jsonRows";
import { decodeText } from "@editor/components/viewer/nonpdf/readTextFile";
import { tokenizeLine } from "@editor/components/viewer/nonpdf/syntax";
import { findMatches } from "@editor/components/viewer/nonpdf/textSearch";
import { readWorkbook } from "@editor/components/viewer/nonpdf/workbook";
import { readZip } from "@editor/components/viewer/nonpdf/zipEntries";

const FIXTURES = path.join(import.meta.dirname, "../../../tests/test-fixtures");

describe("viewer format coverage", () => {
  // PDF flavours the Convert tool names separately but saves as .pdf.
  const NOT_EXTENSIONS = new Set(["any", "image", "pdf", "pdfx", "pdfua"]);
  const formats = [
    ...new Set(
      [...FROM_FORMAT_OPTIONS, ...TO_FORMAT_OPTIONS].map(({ value }) => value),
    ),
  ].filter((value) => !NOT_EXTENSIONS.has(value));

  it.each(formats)("renders .%s, which Convert reads or writes", (ext) => {
    expect(detectNonPdfFileType({ name: `file.${ext}` })).not.toBe("unknown");
    expect(VIEWER_SUPPORTED_EXTENSIONS).toContain(ext);
  });

  it("has a conversion for every format the backend lays out", () => {
    for (const ext of VIEWER_SUPPORTED_EXTENSIONS) {
      if (detectNonPdfFileType({ name: `file.${ext}` }) !== "document")
        continue;
      expect(getEndpointName(ext, "pdf"), ext).not.toBe("");
    }
  });

  it("trusts the extension over a generic text type", () => {
    expect(detectNonPdfFileType({ name: "a.md", type: "text/plain" })).toBe(
      "markdown",
    );
  });

  it.each([
    ["style.xsl", "text/xml"],
    ["view.jsx", "text/plain"],
    ["clip.mp4", "video/mp4"],
  ])("does not open %s on the strength of its MIME type", (name, type) => {
    expect(detectNonPdfFileType({ name, type })).toBe("unknown");
  });
});

describe("decodeText", () => {
  it("reads UTF-8, UTF-16 and Windows-1252", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0xc3, 0xa9]))).toBe(
      "é",
    );
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0xe9, 0x00]))).toBe("é");
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
  });
});

describe("CSV", () => {
  it("handles quotes, embedded newlines and CRLF", () => {
    expect(parseCsv('a,"b ""x"""\r\n"1\n2",3\r\n', ",")).toEqual([
      ["a", 'b "x"'],
      ["1\n2", "3"],
    ]);
  });

  it("detects the delimiter past decimal commas", () => {
    expect(detectDelimiter("name;price\nA;1,50\nB;2,75")).toBe(";");
    expect(detectDelimiter("a,b\n1,2")).toBe(",");
    expect(detectDelimiter("a\tb\n1\t2")).toBe("\t");
  });

  it("sorts numerically with blanks last both ways", () => {
    const values = ["10", "", "9", "1,000"];
    expect([...values].sort((a, b) => compareCells(a, b, true))).toEqual([
      "9",
      "10",
      "1,000",
      "",
    ]);
    expect([...values].sort((a, b) => compareCells(a, b, false))).toEqual([
      "1,000",
      "10",
      "9",
      "",
    ]);
  });
});

describe("JSON", () => {
  const big = "12345678901234567890";

  it("indents without losing digits or touching strings", () => {
    expect(indentJson(`{"id":${big},"s":"a, {b}: \\"c\\"","e":[]}`)).toBe(
      `{\n  "id": ${big},\n  "s": "a, {b}: \\"c\\"",\n  "e": []\n}`,
    );
  });

  it("flattens only open nodes", () => {
    const value = parseJson('{"a":{"b":1},"c":[1,2]}', false);
    expect(flattenJson(value, () => false)).toHaveLength(1);
    expect(
      flattenJson(value, (_path, depth) => depth < 1).map((row) => row.path),
    ).toEqual(["", "/a", "/c"]);
  });

  it("reads JSON Lines as a list", () => {
    expect(parseJson('{"a":1}\n\n{"a":2}\n', true)).toEqual([
      { a: 1 },
      { a: 2 },
    ]);
  });
});

describe("indentXml", () => {
  it("nests elements and leaves mixed content alone", () => {
    expect(
      indentXml(
        '<?xml version="1.0"?><r><a x="1&amp;2"/><p>Hi <b>you</b></p></r>',
      ),
    ).toBe(
      '<?xml version="1.0"?>\n<r>\n  <a x="1&amp;2"/>\n  <p>Hi <b>you</b></p>\n</r>',
    );
  });

  it("rejects malformed XML", () => {
    expect(indentXml("<a><b></a>")).toBeNull();
  });
});

describe("code view", () => {
  it("splits an overlong line without renumbering", () => {
    const rows = toRows(`${"x".repeat(12_000)}\nend`);
    expect(rows.map((row) => row.lineNumber)).toEqual([1, null, null, 2]);
    expect(
      rows
        .slice(0, 3)
        .map((row) => row.text)
        .join(""),
    ).toHaveLength(12_000);
  });

  it("tokenizes without dropping text", () => {
    const json = '  "a": [1.5, true, "x"],';
    expect(
      tokenizeLine(json, "json")
        .map((token) => token.text)
        .join(""),
    ).toBe(json);
    const xml = '<a href="x">t</a><!-- c -->';
    expect(
      tokenizeLine(xml, "markup")
        .map((token) => token.text)
        .join(""),
    ).toBe(xml);
  });

  it("finds literal text whatever its case", () => {
    const lines = ["a.b", "A.B axb"];
    expect(findMatches(2, (i) => lines[i], "a.b")).toEqual([
      { item: 0, start: 0, end: 3 },
      { item: 1, start: 0, end: 3 },
    ]);
  });
});

describe("readWorkbook", () => {
  it.each(["xlsx", "xls", "ods"] as const)("reads %s", (bookType) => {
    const sheet = utils.aoa_to_sheet([
      ["Item", "Total"],
      ["Widget", 1234.5],
    ]);
    sheet["B2"].z = "#,##0.00";
    // ODS stores the displayed text itself rather than deriving it on reading.
    sheet["B2"].w = "1,234.50";
    sheet["!merges"] = [utils.decode_range("A3:B4")];
    const book = utils.book_new(sheet, "First");
    utils.book_append_sheet(book, utils.aoa_to_sheet([["x"]]), "Second");
    const [first, second] = readWorkbook(
      write(book, { type: "array", bookType }) as ArrayBuffer,
    );
    expect(first).toMatchObject({ name: "First", rowCount: 2, columnCount: 2 });
    expect(first.rows[1][1]).toMatchObject({ text: "1,234.50", numeric: true });
    expect(first.merges).toEqual([]);
    expect(second.name).toBe("Second");
  });
});

describe("archives", () => {
  it("lists files in natural order without system clutter", async () => {
    const zip = new JSZip();
    for (const name of ["p10.png", "p2.png", "__MACOSX/p2.png", ".DS_Store"])
      zip.file(name, "x");
    const { entries } = await readZip(
      await zip.generateAsync({ type: "blob" }),
    );
    expect(entries.map((entry) => entry.path)).toEqual(["p2.png", "p10.png"]);
  });

  it("reads the comic fixture", async () => {
    const bytes = readFileSync(path.join(FIXTURES, "sample.cbz"));
    const { entries } = await readZip(new Blob([new Uint8Array(bytes)]));
    expect(entries.length).toBeGreaterThan(0);
  });

  it("resolves references inside the package only", () => {
    expect(resolveEntryPath("site/index.html", "../img/a b.png")).toBe(
      "img/a b.png",
    );
    expect(
      resolveEntryPath("index.html", "https://example.com/a.png"),
    ).toBeNull();
    expect(resolveEntryPath("index.html", "//example.com/a.png")).toBeNull();
    expect(
      resolveEntryPath("index.html", "data:image/png;base64,x"),
    ).toBeNull();
  });

  it("embeds the images and styles a page refers to", async () => {
    const zip = new JSZip();
    zip.file(
      "index.html",
      '<link rel="stylesheet" href="css/a.css"><img src="i.png">',
    );
    zip.file("css/a.css", "body{background:url(../i.png)}");
    zip.file("i.png", "x");
    const html = await inlineHtmlAssets(zip, "index.html");
    expect(html).toContain('<img src="data:image/png;base64,eA==">');
    expect(html).toContain('url("data:image/png;base64,eA==")');
    expect(html).not.toContain("<link");
  });
});
