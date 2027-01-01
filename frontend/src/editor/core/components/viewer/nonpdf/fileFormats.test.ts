// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { detectNonPdfFileType } from "@editor/utils/fileUtils";
import { toRows } from "@editor/components/viewer/nonpdf/CodeView";
import {
  compareCells,
  detectDelimiter,
  parseCsv,
  usesDecimalComma,
} from "@editor/components/viewer/nonpdf/csv";
import { indentJson } from "@editor/components/viewer/nonpdf/formatJson";
import { indentXml } from "@editor/components/viewer/nonpdf/formatXml";
import {
  flattenJson,
  parseJson,
} from "@editor/components/viewer/nonpdf/jsonRows";
import { decodeText } from "@editor/components/viewer/nonpdf/readTextFile";
import { tokenizeLine } from "@editor/components/viewer/nonpdf/syntax";
import { findMatches } from "@editor/components/viewer/nonpdf/textSearch";

describe("detectNonPdfFileType", () => {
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

  it("sorts a decimal-comma column as numbers", () => {
    const values = ["1,5", "1,25", "1.234,50", "-5,25", "", "99,5"];
    const comma = usesDecimalComma(values);
    expect(
      [...values].sort((a, b) => compareCells(a, b, true, comma)),
    ).toEqual(["-5,25", "1,25", "1,5", "99,5", "1.234,50", ""]);
    expect(usesDecimalComma(["1,000", "9", "1.5"])).toBe(false);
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
