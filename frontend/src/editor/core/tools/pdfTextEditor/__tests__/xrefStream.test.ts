import { describe, expect, test } from "vitest";
import { fromLatin1, toLatin1 } from "@editor/tools/pdfTextEditor/pdfdoc/bytes";
import { completeXrefStream } from "@editor/tools/pdfTextEditor/pdfdoc/xrefStream";

const ORIGINAL = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n";
const STREAM_DATA = "\x00\x00\x00\x09\x00";

/** The revision PDFium's incremental save appends: an xref stream with no /Type and no endobj. */
function pdfiumRevision(
  dict = "/Size 10/ID[<0A0B><0C0D>]/W[0 4 1]/Index[1 1]/Length 5",
): {
  bytes: Uint8Array;
  at: number;
} {
  const at = ORIGINAL.length;
  const text =
    `${ORIGINAL}9 0 obj <<${dict}>>stream\r\n${STREAM_DATA}\r\nendstream\r\n` +
    `startxref\r\n${at}\r\n%%EOF\r\n`;
  return { bytes: fromLatin1(text), at };
}

describe("completeXrefStream", () => {
  test("types and closes the stream PDFium appends, leaving what it points at in place", () => {
    const { bytes, at } = pdfiumRevision();
    const text = toLatin1(completeXrefStream(bytes, ORIGINAL.length));
    expect(text.startsWith(ORIGINAL)).toBe(true);
    expect(text.slice(at)).toMatch(
      /^9 0 obj <<[^]*\/Type \/XRef[^]*>>stream\r\n/,
    );
    expect(text).toContain(`\r\n${STREAM_DATA}\r\nendstream\r\nendobj\r\n`);
    expect(text).toMatch(new RegExp(`startxref\\r\\n${at}\\r\\n%%EOF\\r\\n$`));
  });

  test("leaves a complete stream as it is", () => {
    const { bytes } = pdfiumRevision();
    const complete = completeXrefStream(bytes, 0);
    expect(completeXrefStream(complete, 0)).toBe(complete);
  });

  test("leaves a stream before `from` as it is", () => {
    const { bytes } = pdfiumRevision();
    expect(completeXrefStream(bytes, bytes.length)).toBe(bytes);
  });

  test("leaves a classic xref table as it is", () => {
    const bytes = fromLatin1(
      `${ORIGINAL}xref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 2 >>\n` +
        `startxref\n${ORIGINAL.length}\n%%EOF\n`,
    );
    expect(completeXrefStream(bytes, 0)).toBe(bytes);
  });

  test("leaves a stream followed by other content as it is", () => {
    const { bytes, at } = pdfiumRevision();
    const followed = fromLatin1(
      toLatin1(bytes).replace(
        "startxref",
        "10 0 obj\r\n1\r\nendobj\r\nstartxref",
      ),
    );
    expect(toLatin1(followed)).toContain(`startxref\r\n${at}`);
    expect(completeXrefStream(followed, 0)).toBe(followed);
  });
});
