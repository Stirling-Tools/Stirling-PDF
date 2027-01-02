/**
 * A deliberately small view over raw PDF bytes, plus the splicing helpers
 * the passes build their revision objects with.
 *
 * PDFium's public API cannot express some of the repairs the editor needs
 * (see `pdfdoc/passes/*`), so those passes work on the file itself. This is
 * the shared substrate: one scan builds the object index, one walk builds
 * the page list, and everything else is lookups.
 *
 * Everything here is best-effort by design. A file this cannot understand
 * makes every accessor return null, and the calling pass leaves the bytes
 * untouched rather than guessing.
 */
import {
  fromLatin1,
  inflate,
  toLatin1,
  undoPngPredictor,
} from "@editor/tools/pdfTextEditor/pdfdoc/bytes";

/** No legitimate PDF object body runs longer than this. */
const MAX_OBJECT_BYTES = 32 * 1024 * 1024;

const WHITESPACE = new Set([" ", "\t", "\r", "\n", "\f", "\0"]);
const DELIMITER = new Set(["(", ")", "<", ">", "[", "]", "{", "}", "/", "%"]);

/** Span of a value inside an object body. */
/** Deeper than any real number tree; bounds a malformed one without a cycle. */
const MAX_NUMBER_TREE_DEPTH = 32;

export interface ValueSpan {
  /** Index of the first character of the value. */
  start: number;
  /** Index one past the last character of the value. */
  end: number;
  text: string;
}

export interface ObjectExtent {
  start: number;
  /** Offset of the `stream` keyword, or the object's end when it has no stream. */
  dictEnd: number;
  stream: { start: number; end: number } | null;
  /** Offset of `endobj`, -1 when none follows the stream. */
  end: number;
}

export interface NumberTreeEntry {
  /** The object whose body holds the value. */
  objNum: number;
  span: ValueSpan;
}

/**
 * A page's ParentTree value (ISO 32000-1 14.7.4.4). Slot n of `items` names
 * the element that owns MCID n on the page; `items` is null when the value is
 * not an array.
 */
export interface ParentTreeArray {
  /** Where the page's value sits: the array itself, or a reference to it. */
  entry: NumberTreeEntry;
  items: ValueSpan[] | null;
}

interface NumberTreeNode {
  /** Each key's first value, by the key as written, spanning the node's object body. */
  values: Map<string, ValueSpan>;
  kids: NumberTreeKid[];
}

interface NumberTreeKid {
  num: number;
  /** The kid's /Limits, NaN when it has no readable pair. */
  lo: number;
  hi: number;
}

interface ObjectSource {
  /** Generation the file declares for this object; almost always 0. */
  gen: number;
  /** Byte offset of the object's `obj` keyword, for top-level objects. */
  offset?: number;
  /** Pre-extracted body, for objects unpacked from an object stream. */
  body?: string;
}

function isObjectHeaderWhitespace(c: string): boolean {
  return c === " " || c === "\t" || c === "\r" || c === "\n" || c === "\f";
}

function isAsciiDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

/**
 * Read the `num gen obj` header ending at `objAt` by scanning backwards.
 * A regex with `\d+` backtracks quadratically over long digit runs (a PDF
 * metadata value can contain tens of thousands of zeros); this scan touches
 * each digit once.
 */
function parseObjectHeader(
  src: string,
  objAt: number,
): { num: number; gen: number; end: number } | null {
  const end = objAt + 3;
  if (end < src.length) {
    const after = src[end];
    if (
      (after >= "0" && after <= "9") ||
      (after >= "A" && after <= "Z") ||
      (after >= "a" && after <= "z") ||
      after === "_"
    ) {
      return null;
    }
  }
  let i = objAt - 1;
  if (i < 0 || !isObjectHeaderWhitespace(src[i])) return null;
  while (i >= 0 && isObjectHeaderWhitespace(src[i])) i -= 1;
  const genEnd = i + 1;
  while (i >= 0 && isAsciiDigit(src[i])) i -= 1;
  const genStart = i + 1;
  if (genStart === genEnd) return null;
  if (i < 0 || !isObjectHeaderWhitespace(src[i])) return null;
  while (i >= 0 && isObjectHeaderWhitespace(src[i])) i -= 1;
  const numEnd = i + 1;
  while (i >= 0 && isAsciiDigit(src[i])) i -= 1;
  const numStart = i + 1;
  if (numStart === numEnd) return null;
  const num = parseInt(src.slice(numStart, numEnd), 10);
  if (num <= 0 || !Number.isSafeInteger(num)) return null;
  const gen = parseInt(src.slice(genStart, genEnd), 10);
  if (!Number.isSafeInteger(gen) || gen < 0 || gen > 65535) return null;
  return { num, gen, end };
}

export class RawPdf {
  readonly bytes: Uint8Array;
  readonly src: string;
  readonly rootNum: number;
  /** True when the file's newest cross-reference section is a stream. */
  readonly usesXrefStream: boolean;
  readonly startXref: number;
  readonly trailerId: string | null;
  /** The newest trailer's /Info dictionary; null when no trailer names one. */
  readonly infoNum: number | null;
  /** True when the file has an /Encrypt dictionary. */
  readonly encrypted: boolean;

  private readonly objects: Map<number, ObjectSource>;
  private readonly bodyCache = new Map<number, string | null>();
  private pageNums: number[] | null = null;
  /**
   * Number-tree nodes by `objNum:nodeStart`, each read once: one flat /Nums can
   * hold an entry per annotation, and re-reading it per lookup is quadratic.
   */
  private readonly numberTreeNodes = new Map<string, NumberTreeNode | null>();
  /** Highest object number the file has ever used, across all revisions. */
  private highestObj: number;

  private constructor(init: {
    bytes: Uint8Array;
    src: string;
    rootNum: number;
    maxObjNum: number;
    usesXrefStream: boolean;
    startXref: number;
    trailerId: string | null;
    infoNum: number | null;
    encrypted: boolean;
    objects: Map<number, ObjectSource>;
  }) {
    this.bytes = init.bytes;
    this.src = init.src;
    this.rootNum = init.rootNum;
    this.highestObj = init.maxObjNum;
    this.usesXrefStream = init.usesXrefStream;
    this.startXref = init.startXref;
    this.trailerId = init.trailerId;
    this.infoNum = init.infoNum;
    this.encrypted = init.encrypted;
    this.objects = init.objects;
  }

  static async parse(bytes: Uint8Array): Promise<RawPdf | null> {
    const src = toLatin1(bytes);
    if (!src.startsWith("%PDF-") && src.indexOf("%PDF-") > 1024) return null;

    // ONE pass indexes every top-level object. A per-lookup scan of the
    // whole file makes every caller quadratic, and several passes run per
    // open - that is the difference between "opens instantly" and "the tab
    // freezes on a large book".
    const objects = new Map<number, ObjectSource>();
    let maxObjNum = 0;
    let searchFrom = 0;
    while (true) {
      const objAt = src.indexOf("obj", searchFrom);
      if (objAt < 0) break;
      searchFrom = objAt + 3;
      const header = parseObjectHeader(src, objAt);
      if (!header) continue;
      // Later revisions shadow earlier ones, so the last definition wins.
      objects.set(header.num, {
        gen: header.gen,
        offset: header.end,
      });
      if (header.num > maxObjNum) maxObjNum = header.num;
    }
    if (objects.size === 0) return null;

    const startXref = (() => {
      const at = src.lastIndexOf("startxref");
      if (at < 0) return -1;
      const n = parseInt(src.slice(at + 9, at + 40).trim(), 10);
      return Number.isFinite(n) ? n : -1;
    })();
    const usesXrefStream =
      startXref >= 0 && src.slice(startXref, startXref + 4) !== "xref";

    // /Root lives in a trailer dictionary, or - for cross-reference-stream
    // files, which have no `trailer` keyword at all - in the xref stream's
    // own dictionary. Updated files chain trailers and the newest one may
    // carry only /Size and /ID, so walk backwards until /Root turns up.
    let rootNum = -1;
    let trailerId: string | null = null;
    for (let at = src.length; ;) {
      at = src.lastIndexOf("trailer", at - 1);
      if (at < 0) break;
      const chunk = src.slice(at, at + 2048);
      if (trailerId === null) {
        const idm = chunk.match(/\/ID\s*(\[[^\]]*\])/);
        if (idm) trailerId = idm[1];
      }
      const rm = chunk.match(/\/Root\s+(\d+)\s+\d+\s+R/);
      if (rm) {
        rootNum = parseInt(rm[1], 10);
        break;
      }
      if (at === 0) break;
    }
    if (rootNum < 0) {
      const rm = src.match(/\/Root\s+(\d+)\s+\d+\s+R/);
      if (rm) rootNum = parseInt(rm[1], 10);
    }
    if (trailerId === null) {
      const idm = src.match(/\/ID\s*(\[[^\]]*\])/);
      if (idm) trailerId = idm[1];
    }
    if (rootNum <= 0 || !Number.isSafeInteger(rootNum)) return null;

    // Appended objects must number past every revision the file has, not
    // just the newest one, so /Size takes the maximum found anywhere.
    for (const m of src.matchAll(/\/Size\s+(\d+)/g)) {
      const n = parseInt(m[1], 10);
      if (Number.isSafeInteger(n) && n > 0 && n - 1 > maxObjNum) {
        maxObjNum = n - 1;
      }
    }

    const pdf = new RawPdf({
      bytes,
      src,
      rootNum,
      maxObjNum,
      usesXrefStream,
      startXref,
      trailerId,
      infoNum: newestInfo(src, startXref),
      encrypted: /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(src),
      objects,
    });
    await pdf.indexObjectStreams();
    return pdf;
  }

  /**
   * Unpack `/Type /ObjStm` containers so objects stored inside them are
   * reachable. In a PDF 1.5+ file most of the structure - page dictionaries
   * included - lives in these, so without this step the passes see almost
   * nothing.
   */
  private async indexObjectStreams(): Promise<void> {
    const compressed = await this.compressedInNewestXref();
    const containers: number[] = [];
    for (const num of this.objects.keys()) {
      const body = this.objectBody(num);
      if (body && /\/Type\s*\/ObjStm\b/.test(body)) containers.push(num);
    }
    for (const num of containers) {
      const data = await this.streamData(num);
      if (!data) continue;
      const body = this.objectBody(num);
      if (!body) continue;
      const n = this.dictInt(body, "N");
      const first = this.dictInt(body, "First");
      if (n === null || first === null || first < 0) continue;
      const text = toLatin1(data);
      const header = text.slice(0, first).trim();
      const nums = header.length ? header.split(/\s+/).map(Number) : [];
      for (let i = 0; i < n; i += 1) {
        const objNum = nums[i * 2];
        const off = nums[i * 2 + 1];
        if (
          !Number.isSafeInteger(objNum) ||
          objNum <= 0 ||
          !Number.isFinite(off)
        ) {
          continue;
        }
        // A top-level definition usually comes from a later revision and
        // wins - unless the newest xref says this object lives in a stream,
        // in which case the top-level copy is the stale one.
        if (this.objects.has(objNum) && !compressed.has(objNum)) continue;
        const nextOff = i + 1 < n ? nums[i * 2 + 3] : data.length - first;
        const end = Number.isFinite(nextOff) ? first + nextOff : text.length;
        // Objects inside an object stream are generation 0 by definition.
        this.objects.set(objNum, {
          gen: 0,
          body: text.slice(first + off, end),
        });
        // The container scan above cached the stale top-level body.
        this.bodyCache.delete(objNum);
        if (objNum > this.highestObj) this.highestObj = objNum;
      }
    }
  }

  // Object numbers the NEWEST cross-reference section stores inside an object
  // stream (entry type 2). Empty for classic tables, which have no type 2.
  private async compressedInNewestXref(): Promise<Set<number>> {
    const out = new Set<number>();
    if (this.startXref < 0 || !this.usesXrefStream) return out;
    const header = /^(\d+)\s+(\d+)\s+obj\b/.exec(
      this.src.slice(this.startXref, this.startXref + 64),
    );
    if (!header) return out;
    const num = parseInt(header[1], 10);
    const body = this.objectBody(num);
    if (!body || !/\/Type\s*\/XRef\b/.test(body)) return out;
    const data = await this.streamData(num);
    if (!data) return out;

    const wSpan = this.valueSpan(body, "W");
    const w = wSpan
      ? [...wSpan.text.matchAll(/\d+/g)].map((m) => parseInt(m[0], 10))
      : [];
    if (w.length < 3) return out;
    const size = this.dictInt(body, "Size") ?? 0;
    const indexSpan = this.valueSpan(body, "Index");
    const index = indexSpan
      ? [...indexSpan.text.matchAll(/\d+/g)].map((m) => parseInt(m[0], 10))
      : [0, size];

    const rowLen = w[0] + w[1] + w[2];
    if (rowLen <= 0) return out;
    let at = 0;
    for (let g = 0; g + 1 < index.length; g += 2) {
      for (let k = 0; k < index[g + 1]; k += 1) {
        if (at + rowLen > data.length) return out;
        let type = 1;
        if (w[0] > 0) {
          type = 0;
          for (let b = 0; b < w[0]; b += 1) type = (type << 8) | data[at + b];
        }
        if (type === 2) out.add(index[g] + k);
        at += rowLen;
      }
    }
    return out;
  }

  /** Object numbers appended by a revision must start above this. */
  get highestObjectNumber(): number {
    return this.highestObj;
  }

  /** Raw text of an object's body: everything between `obj` and `endobj`. */
  objectBody(num: number): string | null {
    const cached = this.bodyCache.get(num);
    if (cached !== undefined) return cached;
    const entry = this.objects.get(num);
    let body: string | null = null;
    if (entry?.body !== undefined) {
      body = entry.body;
    } else if (entry?.offset !== undefined) {
      // Bounded: an unterminated object in a hostile file would otherwise
      // make every lookup scan to end of file.
      const limit = Math.min(this.src.length, entry.offset + MAX_OBJECT_BYTES);
      const end = this.src.indexOf("endobj", entry.offset);
      body = end < 0 || end > limit ? null : this.src.slice(entry.offset, end);
    }
    this.bodyCache.set(num, body);
    return body;
  }

  /** Generation the file declares for an object, 0 when unknown. */
  generationOf(num: number): number {
    return this.objects.get(num)?.gen ?? 0;
  }

  hasObject(num: number): boolean {
    return this.objects.has(num);
  }

  /** Byte offset of the object body, or -1 when it lives in an ObjStm. */
  bodyOffset(num: number): number {
    return this.objects.get(num)?.offset ?? -1;
  }

  /** The numbers of every object the file's index holds, ascending. */
  objectNumbers(): number[] {
    return [...this.objects.keys()].filter((n) => n > 0).sort((x, y) => x - y);
  }

  /** `/Key 12 0 R` -> 12. */
  dictRef(body: string, key: string): number | null {
    const span = this.valueSpan(body, key);
    if (!span) return null;
    const m = span.text.match(/^(\d+)\s+\d+\s+R\b/);
    return m ? parseInt(m[1], 10) : null;
  }

  /**
   * `/Key 42` -> 42, and null for anything else. Strict on purpose: a lax
   * match reads `/Length 12 0 R` as the integer 12 and truncates the stream.
   */
  dictInt(body: string, key: string): number | null {
    const span = this.valueSpan(body, key);
    if (!span) return null;
    return /^-?\d+$/.test(span.text.trim()) ? parseInt(span.text, 10) : null;
  }

  dictName(body: string, key: string): string | null {
    const span = this.valueSpan(body, key);
    if (!span) return null;
    const m = span.text.match(/^\/([^\s/<>()[\]{}%]*)/);
    return m ? m[1] : null;
  }

  /** Follow `/Key n 0 R` when indirect, else return the direct value text. */
  resolve(body: string, key: string): string | null {
    const span = this.valueSpan(body, key);
    if (!span) return null;
    const m = span.text.match(/^(\d+)\s+\d+\s+R\b/);
    if (m) return this.objectBody(parseInt(m[1], 10));
    return span.text;
  }

  /**
   * Locate the value of `/Key` in the object's OUTERMOST dictionary.
   *
   * Depth-aware on purpose: a naive regex happily matches a `/Contents`
   * buried in a nested annotation dictionary, and rewriting that instead of
   * the page's own entry produces a file that opens but renders nothing.
   */
  valueSpan(body: string, key: string): ValueSpan | null {
    const entry = findEntry(body, key);
    return entry
      ? {
          start: entry.start,
          end: entry.end,
          text: body.slice(entry.start, entry.end),
        }
      : null;
  }

  /**
   * Find the value a number tree (ISO 32000-1 7.9.7) holds for `key`. The
   * tree is `/treeKey` in the body of object `holderNum`, written directly or
   * by reference. The span is into the body of the returned object, so a
   * caller can splice a replacement into it and append that object.
   */
  numberTreeEntry(
    holderNum: number,
    treeKey: string,
    key: number,
  ): NumberTreeEntry | null {
    const holder = this.objectBody(holderNum);
    const span = holder ? this.valueSpan(holder, treeKey) : null;
    if (!holder || !span) return null;
    const ref = span.text.match(/^(\d+)\s+\d+\s+R\b/);
    if (!ref)
      return this.searchNumberTree(holderNum, span.start, key, new Set(), 0);
    return this.searchNumberTree(parseInt(ref[1], 10), 0, key, new Set(), 0);
  }

  /** The ParentTree value for `/StructParents key`, or null when the tree has none. */
  parentTreeArray(treeRoot: number, key: number): ParentTreeArray | null {
    const entry = this.numberTreeEntry(treeRoot, "ParentTree", key);
    if (!entry) return null;
    const ref = referencedObject(entry.span.text);
    const list = ref === null ? entry.span.text : this.objectBody(ref)?.trim();
    return { entry, items: list ? arrayItems(list) : null };
  }

  private searchNumberTree(
    objNum: number,
    nodeStart: number,
    key: number,
    seen: Set<number>,
    depth: number,
  ): NumberTreeEntry | null {
    if (depth > MAX_NUMBER_TREE_DEPTH) return null;
    // A direct node shares its holder's number, so only indirect ones can cycle.
    if (nodeStart === 0) {
      if (seen.has(objNum)) return null;
      seen.add(objNum);
    }
    const node = this.numberTreeNode(objNum, nodeStart);
    if (!node) return null;
    const span = node.values.get(String(key));
    if (span) return { objNum, span: { ...span } };

    for (const { num, lo, hi } of node.kids) {
      // /Limits is only an index; without both bounds, search the kid anyway.
      if (
        Number.isInteger(lo) &&
        Number.isInteger(hi) &&
        (key < lo || key > hi)
      )
        continue;
      const found = this.searchNumberTree(num, 0, key, seen, depth + 1);
      if (found) return found;
    }
    return null;
  }

  private numberTreeNode(
    objNum: number,
    nodeStart: number,
  ): NumberTreeNode | null {
    const id = `${objNum}:${nodeStart}`;
    const cached = this.numberTreeNodes.get(id);
    if (cached !== undefined) return cached;
    const body = this.objectBody(objNum);
    const node = body ? this.readNumberTreeNode(body, nodeStart) : null;
    this.numberTreeNodes.set(id, node);
    return node;
  }

  private readNumberTreeNode(body: string, nodeStart: number): NumberTreeNode {
    const node = body.slice(nodeStart);
    const values = new Map<string, ValueSpan>();
    const nums = this.valueSpan(node, "Nums");
    const pairs = nums ? arrayItems(nums.text) : null;
    if (nums && pairs) {
      const at = nodeStart + nums.start;
      for (let i = 0; i + 1 < pairs.length; i += 2) {
        const value = pairs[i + 1];
        if (values.has(pairs[i].text)) continue;
        values.set(pairs[i].text, {
          start: at + value.start,
          end: at + value.end,
          text: value.text,
        });
      }
    }

    const kids: NumberTreeKid[] = [];
    const refs = this.resolve(node, "Kids");
    for (const m of refs?.matchAll(/(\d+)\s+\d+\s+R/g) ?? []) {
      const num = parseInt(m[1], 10);
      const kid = this.objectBody(num);
      const limits = kid ? this.resolve(kid, "Limits") : null;
      const [lo = NaN, hi = NaN] =
        (limits ? arrayItems(limits.trim()) : null)?.map((b) =>
          Number(b.text),
        ) ?? [];
      kids.push({ num, lo, hi });
    }
    return { values, kids };
  }

  /** Where a top-level object's dictionary, stream payload and `endobj` sit in `src`; null when it has no offset. */
  objectExtent(num: number): ObjectExtent | null {
    const start = this.bodyOffset(num);
    const body = start < 0 ? null : this.objectBody(num);
    if (body === null) return null;
    const valueEnd = scanValueEnd(body, skipWhitespace(body, 0));
    const keyword = /^\s*stream\b/.exec(body.slice(valueEnd));
    const kw = keyword ? valueEnd + keyword[0].length - "stream".length : -1;
    if (kw < 0) {
      const end = start + body.length;
      return { start, dictEnd: end, stream: null, end };
    }
    let dataStart = start + kw + "stream".length;
    if (this.src[dataStart] === "\r") dataStart += 1;
    if (this.src[dataStart] === "\n") dataStart += 1;

    let length = this.dictInt(body, "Length");
    if (length === null) {
      const ref = this.dictRef(body, "Length");
      if (ref !== null) {
        const lenBody = this.objectBody(ref);
        const m = lenBody?.match(/-?\d+/);
        if (m) length = parseInt(m[0], 10);
      }
    }
    let dataEnd = length !== null && length >= 0 ? dataStart + length : -1;
    // A wrong /Length is common enough in the wild that trusting it blindly
    // truncates real content; verify against the endstream keyword.
    const marker = this.src.indexOf("endstream", dataStart);
    const confirmed =
      dataEnd >= 0 &&
      /^\s*endstream/.test(this.src.slice(dataEnd, dataEnd + 16));
    if (!confirmed && (dataEnd < 0 || marker < 0 || dataEnd > marker)) {
      dataEnd = marker < 0 ? this.bytes.length : marker;
      while (
        dataEnd > dataStart &&
        (this.src[dataEnd - 1] === "\n" || this.src[dataEnd - 1] === "\r")
      ) {
        dataEnd -= 1;
      }
    }
    return {
      start,
      dictEnd: start + kw,
      stream: { start: dataStart, end: dataEnd },
      end: this.src.indexOf("endobj", dataEnd),
    };
  }

  /** Decoded stream payload for an object, or null when unsupported. */
  async streamData(num: number): Promise<Uint8Array | null> {
    const extent = this.objectExtent(num);
    const body = this.objectBody(num);
    if (!extent?.stream || body === null) return null;
    let data = this.bytes.subarray(extent.stream.start, extent.stream.end);

    const filters = this.filterNames(body);
    if (filters === null) return null;
    if (filters.length === 0) return data;
    if (filters.some((f) => f !== "FlateDecode")) return null;
    for (let i = 0; i < filters.length; i += 1) {
      const out = await inflate(data);
      if (!out) return null;
      data = out;
    }
    return this.applyPredictor(body, data);
  }

  /** Null means "there is a filter here I cannot read", never "no filter". */
  private filterNames(body: string): string[] | null {
    const span = this.valueSpan(body, "Filter");
    if (!span) return [];
    // An indirect /Filter would otherwise look like no filter at all, and the
    // still-compressed bytes would be handed back as decoded content.
    if (/^\d+\s+\d+\s+R\b/.test(span.text)) return null;
    if (span.text.startsWith("/")) {
      const m = span.text.match(/^\/([^\s/<>()[\]{}%]*)/);
      return m ? [m[1]] : [];
    }
    if (span.text.startsWith("[")) {
      return [...span.text.matchAll(/\/([^\s/<>()[\]{}%]+)/g)].map((m) => m[1]);
    }
    return null;
  }

  private applyPredictor(body: string, data: Uint8Array): Uint8Array | null {
    const parms = this.valueSpan(body, "DecodeParms");
    if (!parms) return data;
    if (/^\d+\s+\d+\s+R\b/.test(parms.text)) return null;
    const dict = parms.text;
    const int = (key: string, dflt: number): number => {
      const m = dict.match(new RegExp(`/${key}\\s+(\\d+)`));
      return m ? parseInt(m[1], 10) : dflt;
    };
    const predictor = int("Predictor", 1);
    if (predictor < 10) return data;
    return undoPngPredictor(
      data,
      int("Colors", 1),
      int("BitsPerComponent", 8),
      int("Columns", 1),
    );
  }

  /**
   * Object numbers of every page, in document order.
   *
   * Walked once and cached: re-walking from the root per page index turns a
   * few-hundred-page document into a quadratic traversal.
   */
  pageNumbers(): number[] {
    if (this.pageNums) return this.pageNums;
    const out: number[] = [];
    const root = this.objectBody(this.rootNum);
    const pagesNum = root ? this.dictRef(root, "Pages") : null;
    const seen = new Set<number>();
    const visit = (num: number, depth: number): void => {
      if (depth > 64 || seen.has(num)) return;
      seen.add(num);
      const body = this.objectBody(num);
      if (!body) return;
      const type = this.dictName(body, "Type");
      if (type === "Page") {
        out.push(num);
        return;
      }
      if (!this.valueSpan(body, "Kids")) {
        if (type === null) out.push(num);
        return;
      }
      const kids = this.resolve(body, "Kids") ?? "";
      for (const m of kids.matchAll(/(\d+)\s+\d+\s+R/g)) {
        visit(parseInt(m[1], 10), depth + 1);
      }
    };
    if (pagesNum !== null) visit(pagesNum, 0);
    this.pageNums = out;
    return out;
  }

  pageNumberAt(pageIndex: number): number | null {
    const pages = this.pageNumbers();
    return pageIndex >= 0 && pageIndex < pages.length ? pages[pageIndex] : null;
  }

  /**
   * Resolve a key on a page, walking `/Parent` for the inheritable ones
   * (`/Resources`, `/MediaBox`, `/CropBox`, `/Rotate`). A page that inherits
   * its resources is common, and treating it as having none silently
   * disables every pass that needs them.
   */
  pageInherited(pageNum: number, key: string): string | null {
    let num: number | null = pageNum;
    for (let depth = 0; num !== null && depth < 64; depth += 1) {
      const body: string | null = this.objectBody(num);
      if (!body) return null;
      const direct = this.resolve(body, key);
      if (direct !== null) return direct;
      num = this.dictRef(body, "Parent");
    }
    return null;
  }

  /** Concatenated, decoded content stream(s) of a page. */
  async pageContent(pageNum: number): Promise<Uint8Array | null> {
    const body = this.objectBody(pageNum);
    if (!body) return null;
    const refs = this.contentRefs(body);
    if (refs.length === 0) return null;
    const parts: Uint8Array[] = [];
    for (const ref of refs) {
      const data = await this.streamData(ref);
      if (!data) return null;
      parts.push(data);
      parts.push(fromLatin1("\n"));
    }
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  /** Object numbers backing a page's `/Contents`, in order. */
  contentRefs(pageBody: string): number[] {
    const span = this.valueSpan(pageBody, "Contents");
    if (!span) return [];
    if (span.text.startsWith("[")) {
      return [...span.text.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) =>
        parseInt(m[1], 10),
      );
    }
    const m = span.text.match(/^(\d+)\s+\d+\s+R\b/);
    return m ? [parseInt(m[1], 10)] : [];
  }
}

// Far past any real trailer or cross-reference stream dictionary; bounds the
// text a crafted /Prev chain can have each section read.
const SECTION_DICT_SPAN = 65_536;
const MAX_XREF_SECTIONS = 1024;

/**
 * The /Info of the newest cross-reference section that has the entry, walking
 * /Prev from startxref. Every section should repeat it (ISO 32000-1 7.5.6), so
 * an older section's stands in for one a writer dropped; a null value is no
 * Info dictionary. Searching the text for `trailer` instead reads the older
 * classic trailer of a file updated with a cross-reference stream, so that is
 * only the fallback for a startxref that leads to no section.
 */
function newestInfo(src: string, startXref: number): number | null {
  const visited = new Set<number>();
  for (let at = startXref; at >= 0;) {
    if (visited.has(at) || visited.size >= MAX_XREF_SECTIONS) break;
    visited.add(at);
    const dict = sectionDictionary(src, at);
    if (dict === null) break;
    const info = infoEntry(dict);
    if (info !== undefined) return info;
    const prev = /\/Prev\s+(\d+)/.exec(dict);
    if (!prev) return null;
    const nextAt = parseInt(prev[1], 10);
    if (!Number.isSafeInteger(nextAt) || nextAt < 0) break;
    at = nextAt;
  }
  return scannedInfo(src);
}

/** The trailer dictionary of the classic section at `at`, or the dictionary of the cross-reference stream there. */
function sectionDictionary(src: string, at: number): string | null {
  let start = at;
  while (start < src.length && WHITESPACE.has(src[start])) start += 1;
  let dictAt: number;
  let endToken: string;
  if (src.startsWith("xref", start)) {
    dictAt = src.indexOf("trailer", start);
    endToken = "startxref";
  } else if (/^\d+\s+\d+\s+obj\b/.test(src.slice(start, start + 32))) {
    dictAt = start;
    endToken = "stream";
  } else {
    return null;
  }
  if (dictAt < 0) return null;
  const span = src.slice(dictAt, dictAt + SECTION_DICT_SPAN);
  const end = span.indexOf(endToken);
  return end < 0 ? span : span.slice(0, end);
}

/** The /Info a dictionary names: null for a null value, undefined without the entry. */
function infoEntry(dict: string): number | null | undefined {
  const m = /\/Info\s+(?:(\d+)\s+\d+\s+R|null\b)/.exec(dict);
  if (!m) return undefined;
  if (m[1] === undefined) return null;
  const num = parseInt(m[1], 10);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function scannedInfo(src: string): number | null {
  let at = src.lastIndexOf("trailer");
  if (at < 0) {
    const last = [...src.matchAll(/\/Info\s+(\d+)\s+\d+\s+R/g)].at(-1);
    if (!last) return null;
    const num = parseInt(last[1], 10);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  for (; at >= 0; at = at > 0 ? src.lastIndexOf("trailer", at - 1) : -1) {
    const span = src.slice(at, at + 2048);
    const end = span.indexOf("startxref");
    const info = infoEntry(end < 0 ? span : span.slice(0, end));
    if (info !== undefined) return info;
  }
  return null;
}

/**
 * Replace a dictionary entry's value, keeping the result lexable.
 *
 * Producers write `/Contents[8 0 R]` with no separator, so splicing a plain
 * `11 0 R` straight in yields the single name token `/Contents11` and the
 * page silently loses its content.
 */
export function spliceValue(
  body: string,
  span: ValueSpan,
  replacement: string,
): string {
  const before = body[span.start - 1];
  const needsGap =
    before !== undefined &&
    !WHITESPACE.has(before) &&
    !DELIMITER.has(before) &&
    !WHITESPACE.has(replacement[0]) &&
    !DELIMITER.has(replacement[0]);
  return (
    body.slice(0, span.start) +
    (needsGap ? " " : "") +
    replacement +
    body.slice(span.end)
  );
}

/**
 * Set `/Key` in the body's outermost dictionary to `value`, a serialised PDF
 * object, adding the entry when absent. Null when the body has no complete
 * dictionary to put it in.
 */
export function setDictEntry(
  body: string,
  key: string,
  value: string,
): string | null {
  const entry = findEntry(body, key);
  if (entry) {
    return spliceValue(
      body,
      {
        start: entry.start,
        end: entry.end,
        text: body.slice(entry.start, entry.end),
      },
      value,
    );
  }
  const open = body.indexOf("<<");
  if (open < 0) return null;
  const close = scanValueEnd(body, open);
  if (body.slice(close - 2, close) !== ">>") return null;
  return `${body.slice(0, close - 2)} /${key} ${value} ${body.slice(close - 2)}`;
}

/** Drop `/Key` and its value from the body's outermost dictionary. */
export function removeDictEntry(body: string, key: string): string {
  const entry = findEntry(body, key);
  return entry ? body.slice(0, entry.keyStart) + body.slice(entry.end) : body;
}

/**
 * The elements of a serialised array, each as one complete object: an
 * indirect reference is one element, not three. Spans are into `text`. Null
 * when `text` is not an array this can read.
 */
/** `12 0 R` -> 12; null for anything that is not a single reference. */
export function referencedObject(text: string): number | null {
  const m = text.match(/^(\d+)\s+\d+\s+R$/);
  return m ? parseInt(m[1], 10) : null;
}

/** A reference to object `num`, at the generation the file has it. */
export function indirectRef(pdf: RawPdf, num: number): string {
  return `${num} ${pdf.generationOf(num)} R`;
}

export function arrayItems(text: string): ValueSpan[] | null {
  if (text[0] !== "[") return null;
  const items: ValueSpan[] = [];
  let i = 1;
  for (;;) {
    i = skipWhitespace(text, i);
    if (text[i] === "%") {
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
      continue;
    }
    if (i >= text.length) return null;
    if (text[i] === "]") return items;
    const end = scanValueEnd(text, i);
    // A token the scanner cannot consume, such as a stray `)`, would loop forever.
    if (end <= i) return null;
    items.push({ start: i, end, text: text.slice(i, end) });
    i = end;
  }
}

interface Entry {
  keyStart: number;
  start: number;
  end: number;
}

function findEntry(body: string, key: string): Entry | null {
  let found: Entry | null = null;
  visitEntries(body, (name, entry) => {
    if (name === key) found = entry;
    return found !== null;
  });
  return found;
}

/** The keys of the outermost dictionary in `body`, without their slashes; null when there is none. */
export function dictKeys(body: string): string[] | null {
  const keys: string[] = [];
  const read = visitEntries(body, (name) => {
    keys.push(name);
    return false;
  });
  return read ? keys : null;
}

/**
 * Visit the entries of the outermost dictionary in `body` until `visit`
 * returns true. False when `body` has no dictionary.
 */
function visitEntries(
  body: string,
  visit: (key: string, entry: Entry) => boolean,
): boolean {
  const open = body.indexOf("<<");
  if (open < 0) return false;
  let i = open + 2;
  let depth = 1;
  while (i < body.length) {
    const ch = body[i];
    if (ch === "%") {
      while (i < body.length && body[i] !== "\n" && body[i] !== "\r") i += 1;
      continue;
    }
    if (ch === "(") {
      i = skipLiteralString(body, i);
      continue;
    }
    if (ch === "<" && body[i + 1] === "<") {
      depth += 1;
      i += 2;
      continue;
    }
    if (ch === "<") {
      i = skipHexString(body, i);
      continue;
    }
    if (ch === ">" && body[i + 1] === ">") {
      depth -= 1;
      i += 2;
      if (depth === 0) return true;
      continue;
    }
    if (ch === "[" || ch === "]") {
      i += 1;
      continue;
    }
    if (ch === "/" && depth === 1) {
      const nameEnd = scanNameEnd(body, i + 1);
      const start = skipWhitespace(body, nameEnd);
      const end = scanValueEnd(body, start);
      if (visit(body.slice(i + 1, nameEnd), { keyStart: i, start, end })) {
        return true;
      }
      // Past the value too: in `/S /P /P 9 0 R` the value /P is not the key.
      i = end;
      continue;
    }
    i += 1;
  }
  return true;
}

function skipWhitespace(text: string, at: number): number {
  let i = at;
  while (i < text.length && WHITESPACE.has(text[i])) i += 1;
  return i;
}

function scanNameEnd(text: string, at: number): number {
  let i = at;
  while (
    i < text.length &&
    !WHITESPACE.has(text[i]) &&
    !DELIMITER.has(text[i])
  ) {
    i += 1;
  }
  return i;
}

/** Past the `>` closing the hex string at `at`, which would otherwise read as half of a dictionary's `>>`. */
function skipHexString(text: string, at: number): number {
  const close = text.indexOf(">", at);
  return close < 0 ? text.length : close + 1;
}

function skipLiteralString(text: string, at: number): number {
  let i = at + 1;
  let depth = 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    i += 1;
  }
  return i;
}

/** Sticky, so a value is matched where it starts without copying the rest of the body. */
const REF_AT = /\d+\s+\d+\s+R\b/y;

/** End index of one complete object starting at `at`. */
function scanValueEnd(text: string, at: number): number {
  let i = at;
  if (text[i] === "(") return skipLiteralString(text, i);
  if (text[i] === "<" && text[i + 1] === "<") {
    let depth = 0;
    while (i < text.length) {
      if (text[i] === "(") {
        i = skipLiteralString(text, i);
        continue;
      }
      if (text[i] === "<" && text[i + 1] === "<") {
        depth += 1;
        i += 2;
        continue;
      }
      if (text[i] === "<") {
        i = skipHexString(text, i);
        continue;
      }
      if (text[i] === ">" && text[i + 1] === ">") {
        depth -= 1;
        i += 2;
        if (depth === 0) return i;
        continue;
      }
      i += 1;
    }
    return i;
  }
  if (text[i] === "<") return skipHexString(text, i);
  if (text[i] === "[") {
    let depth = 0;
    while (i < text.length) {
      if (text[i] === "(") {
        i = skipLiteralString(text, i);
        continue;
      }
      if (text[i] === "[") depth += 1;
      else if (text[i] === "]") {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
      i += 1;
    }
    return i;
  }
  // Bare token(s). An indirect reference is three tokens, so consume them
  // together or `/Length 12 0 R` reads back as the integer 12.
  REF_AT.lastIndex = i;
  const refMatch = REF_AT.exec(text);
  if (refMatch) return i + refMatch[0].length;
  if (text[i] === "/") return scanNameEnd(text, i + 1);
  while (
    i < text.length &&
    !WHITESPACE.has(text[i]) &&
    !DELIMITER.has(text[i])
  ) {
    i += 1;
  }
  return i;
}
