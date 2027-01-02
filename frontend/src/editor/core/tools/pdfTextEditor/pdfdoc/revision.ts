/**
 * Append an incremental revision to a PDF.
 *
 * Everything the raw-PDF passes do is expressed as "add these objects,
 * shadow those ones" and appended to the end of the file. That is the only
 * edit shape that leaves the original bytes untouched, which matters twice
 * over: existing digital signatures keep verifying against their own
 * revision, and a pass that turns out to be wrong can never destroy content
 * that was already there.
 */
import {
  concatBytes,
  fromLatin1,
} from "@editor/tools/pdfTextEditor/pdfdoc/bytes";
import type { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";

export interface RevisionObject {
  num: number;
  /** Complete object body, everything that goes between `obj` and `endobj`. */
  body: Uint8Array;
}

/** Build the body of a stream object from its dictionary and payload. */
export function streamObject(
  dictWithoutLength: string,
  data: Uint8Array,
): Uint8Array {
  const trimmed = dictWithoutLength.trim();
  const inner = trimmed.replace(/^<<|>>$/g, "").trim();
  const head = `<< ${inner} /Length ${data.length} >>\nstream\n`;
  return concatBytes([fromLatin1(head), data, fromLatin1("\nendstream")]);
}

export function plainObject(body: string): Uint8Array {
  return fromLatin1(body);
}

/**
 * Highest object number a revision may allocate. Leaves room for the xref
 * stream object and the `/Size` entry a revision needs without leaving the
 * safe-integer range.
 */
export const MAX_OBJECT_NUMBER = Number.MAX_SAFE_INTEGER - 2;

/** Whether `num` can be used as an object number in an appended revision. */
export function isAllocatableObjectNumber(num: number): boolean {
  return Number.isSafeInteger(num) && num > 0 && num <= MAX_OBJECT_NUMBER;
}

/**
 * A number for a new object: above every object the file has and every one
 * in `bodies`, so passes adding objects to one revision never collide. Null
 * when the file has no safe integer left to allocate.
 */
export function unusedObjectNumber(
  pdf: RawPdf,
  bodies: ReadonlyMap<number, string>,
): number | null {
  let highest = pdf.highestObjectNumber;
  if (!Number.isSafeInteger(highest) || highest < 0) return null;
  for (const num of bodies.keys()) {
    if (!Number.isSafeInteger(num) || num <= 0) return null;
    highest = Math.max(highest, num);
  }
  const next = highest + 1;
  return isAllocatableObjectNumber(next) ? next : null;
}

/**
 * Serialise `objects` as a new revision appended to `pdf`, whose trailer names
 * `info` as the document's /Info, or else the file's own /Info: readers take it
 * from the newest trailer only, so a revision without it drops the metadata
 * (ISO 32000-1 7.5.6).
 *
 * Returns null when the file's structure is not one this can extend safely -
 * the caller then keeps the original bytes, which is always a valid outcome.
 */
export function appendRevision(
  pdf: RawPdf,
  objects: RevisionObject[],
  info?: number,
): Uint8Array | null {
  if (objects.length === 0) return pdf.bytes;
  if (pdf.startXref < 0) return null;
  if (!isAllocatableObjectNumber(pdf.highestObjectNumber)) return null;
  if (!isAllocatableObjectNumber(pdf.rootNum)) return null;

  const sorted = [...objects].sort((a, b) => a.num - b.num);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].num === sorted[i - 1].num) return null;
  }
  for (const obj of sorted) {
    if (!isAllocatableObjectNumber(obj.num)) return null;
  }
  const infoNum = info ?? pdf.infoNum;
  if (infoNum !== null && !isAllocatableObjectNumber(infoNum)) return null;

  const parts: Uint8Array[] = [pdf.bytes];
  let at = pdf.bytes.length;
  // PDFium and most producers end the file with `%%EOF` and no trailing
  // newline; starting the revision on its own line keeps the appended
  // objects lexable regardless.
  const lead = fromLatin1("\n");
  parts.push(lead);
  at += lead.length;

  const offsets = new Map<number, number>();
  const gens = new Map<number, number>();
  for (const obj of sorted) {
    // Rewriting at generation 0 would orphan every reference that names the
    // object's real generation.
    const gen = pdf.generationOf(obj.num);
    gens.set(obj.num, gen);
    const header = fromLatin1(`${obj.num} ${gen} obj\n`);
    offsets.set(obj.num, at);
    parts.push(header, obj.body, fromLatin1("\nendobj\n"));
    at += header.length + obj.body.length + "\nendobj\n".length;
  }

  // Above everything in the batch, not just above the file: callers allocate
  // their new objects from the same high-water mark, so basing this on that
  // mark alone hands the xref stream a number a content stream already has -
  // and the page then resolves its content to the cross-reference stream.
  const xrefStreamNum = pdf.usesXrefStream
    ? Math.max(pdf.highestObjectNumber, sorted[sorted.length - 1].num) + 1
    : -1;
  const size = Math.max(
    pdf.highestObjectNumber + 1,
    sorted[sorted.length - 1].num + 1,
    xrefStreamNum >= 0 ? xrefStreamNum + 1 : 0,
  );
  if (pdf.usesXrefStream && !Number.isSafeInteger(xrefStreamNum)) return null;
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  const idPart = pdf.trailerId ? ` /ID ${pdf.trailerId}` : "";
  const infoPart =
    infoNum === null ? "" : ` /Info ${infoNum} ${pdf.generationOf(infoNum)} R`;
  const rootRef = `${pdf.rootNum} ${pdf.generationOf(pdf.rootNum)} R`;

  if (xrefStreamNum < 0) {
    const xrefAt = at;
    let table = "xref\n";
    for (const [first, nums] of runsOf(sorted.map((o) => o.num))) {
      table += `${first} ${nums.length}\n`;
      for (const num of nums) {
        const gen = String(gens.get(num) ?? 0).padStart(5, "0");
        table += `${String(offsets.get(num) ?? 0).padStart(10, "0")} ${gen} n \n`;
      }
    }
    table +=
      `trailer\n<< /Size ${size} /Root ${rootRef} ` +
      `/Prev ${pdf.startXref}${idPart}${infoPart} >>\n` +
      `startxref\n${xrefAt}\n%%EOF\n`;
    parts.push(fromLatin1(table));
    return concatBytes(parts);
  }

  // Cross-reference-stream file: the update must be a stream too. A classic
  // table whose /Prev points at a stream is not a structure readers accept.
  offsets.set(xrefStreamNum, at);
  const entryNums = [...sorted.map((o) => o.num), xrefStreamNum].sort(
    (a, b) => a - b,
  );
  const groups = [...runsOf(entryNums)];
  const index: number[] = [];
  const rows: number[][] = [];
  for (const [first, nums] of groups) {
    index.push(first, nums.length);
    for (const num of nums) {
      const off = offsets.get(num) ?? 0;
      rows.push([1, off, gens.get(num) ?? 0]);
    }
  }
  const data = new Uint8Array(rows.length * 7);
  rows.forEach((row, i) => {
    const base = i * 7;
    data[base] = row[0];
    data[base + 1] = (row[1] >>> 24) & 0xff;
    data[base + 2] = (row[1] >>> 16) & 0xff;
    data[base + 3] = (row[1] >>> 8) & 0xff;
    data[base + 4] = row[1] & 0xff;
    data[base + 5] = (row[2] >>> 8) & 0xff;
    data[base + 6] = row[2] & 0xff;
  });
  const dict =
    `<< /Type /XRef /W [1 4 2] /Index [${index.join(" ")}] ` +
    `/Size ${size} /Root ${rootRef} /Prev ${pdf.startXref}${idPart}${infoPart} >>`;
  const xrefBody = streamObject(dict, data);
  const header = fromLatin1(`${xrefStreamNum} 0 obj\n`);
  parts.push(header, xrefBody, fromLatin1("\nendobj\n"));
  parts.push(fromLatin1(`startxref\n${at}\n%%EOF\n`));
  return concatBytes(parts);
}

/** Rewrite `objects` in place, for when a new revision would keep the old bytes; null unless the file has one classic xref table. */
export function replaceObjects(
  pdf: RawPdf,
  objects: RevisionObject[],
): Uint8Array | null {
  const xref = pdf.startXref;
  if (xref < 0 || pdf.src.slice(xref, xref + 4) !== "xref") return null;
  const tail = pdf.src.slice(xref);
  const trailerAt = tail.indexOf("trailer");
  const startxrefAt = tail.lastIndexOf("startxref");
  if (trailerAt < 0 || startxrefAt < trailerAt) return null;
  const trailer = tail.slice(trailerAt, startxrefAt);
  if (/\/(Prev|XRefStm)\b/.test(trailer)) return null;

  for (const { num } of objects) {
    if (!Number.isSafeInteger(num) || num <= 0) return null;
  }

  const spans: Array<{
    start: number;
    end: number;
    bytes: Uint8Array;
    delta: number;
  }> = [];
  for (const { num, body } of objects) {
    const extent = pdf.objectExtent(num);
    if (!extent || extent.end < 0 || extent.end > xref) return null;
    const { start, end } = extent;
    const bytes = concatBytes([fromLatin1("\n"), body, fromLatin1("\n")]);
    spans.push({ start, end, bytes, delta: bytes.length - (end - start) });
  }
  spans.sort((a, b) => a.start - b.start);
  const shifted = (offset: number): number =>
    spans.reduce((at, s) => (s.start < offset ? at + s.delta : at), offset);

  const parts: Uint8Array[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) return null;
    parts.push(pdf.bytes.subarray(cursor, span.start), span.bytes);
    cursor = span.end;
  }
  parts.push(pdf.bytes.subarray(cursor, xref));
  const table = tail
    .slice(0, trailerAt)
    .replace(
      /(\d{10}) (\d{5}) n/g,
      (_entry, offset: string, generation: string) =>
        `${String(shifted(parseInt(offset, 10))).padStart(10, "0")} ${generation} n`,
    );
  parts.push(
    fromLatin1(`${table}${trailer}startxref\n${shifted(xref)}\n%%EOF\n`),
  );
  return concatBytes(parts);
}

/** Group sorted object numbers into consecutive runs for xref subsections. */
function* runsOf(nums: number[]): Generator<[number, number[]]> {
  let run: number[] = [];
  for (const num of nums) {
    if (run.length === 0 || num === run[run.length - 1] + 1) {
      run.push(num);
      continue;
    }
    yield [run[0], run];
    run = [num];
  }
  if (run.length > 0) yield [run[0], run];
}
