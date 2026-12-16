import {
  concatBytes,
  fromLatin1,
  toLatin1,
} from "@editor/tools/pdfTextEditor/pdfdoc/bytes";
import { setDictEntry } from "@editor/tools/pdfTextEditor/pdfdoc/raw";

const OBJECT_HEADER = /^\d+\s+\d+\s+obj\s*/;

/**
 * `bytes` with the cross-reference stream its last startxref names given the
 * /Type /XRef and closing endobj that ISO 32000-1 7.5.8 requires. PDFium's
 * incremental save leaves both out, and veraPDF cannot parse the file without
 * them. Bytes before `from` are never changed, so a signed revision there
 * still verifies. Returned unchanged when the stream is complete, starts
 * before `from`, or is followed by anything but whitespace, since adding
 * bytes would then move objects the cross-reference data points at.
 */
export function completeXrefStream(
  bytes: Uint8Array,
  from: number,
): Uint8Array {
  const text = toLatin1(bytes);
  const startxref = text.lastIndexOf("startxref");
  if (startxref < 0) return bytes;
  const at = Number(/^startxref\s+(\d+)/.exec(text.slice(startxref))?.[1]);
  if (!Number.isInteger(at) || at < from || at >= startxref) return bytes;
  const header = OBJECT_HEADER.exec(text.slice(at, startxref));
  if (!header) return bytes;

  const dictStart = at + header[0].length;
  const keyword = text.indexOf("stream", dictStart);
  if (keyword < 0 || keyword > startxref) return bytes;
  const dict = text.slice(dictStart, keyword);
  const length = Number(/\/Length\s+(\d+)/.exec(dict)?.[1]);
  const eol = /^stream(\r\n|\n)/.exec(text.slice(keyword, startxref));
  if (!Number.isInteger(length) || !eol) return bytes;
  const dataEnd = keyword + eol[0].length + length;
  const close = /^\s*endstream/.exec(text.slice(dataEnd, startxref));
  if (!close) return bytes;
  const streamEnd = dataEnd + close[0].length;
  const rest = text.slice(streamEnd, startxref);
  const terminated = /^\s*endobj\s*$/.test(rest);
  if (!terminated && rest.trim() !== "") return bytes;

  const typed = /\/Type\s*\/XRef\b/.test(dict);
  if (typed && terminated) return bytes;
  const typedDict = typed ? dict : setDictEntry(dict, "Type", "/XRef");
  if (typedDict === null) return bytes;
  return concatBytes([
    bytes.subarray(0, dictStart),
    fromLatin1(typedDict),
    bytes.subarray(keyword, streamEnd),
    fromLatin1(terminated ? "" : "\r\nendobj"),
    bytes.subarray(streamEnd),
  ]);
}
