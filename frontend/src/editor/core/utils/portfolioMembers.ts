import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  decodePDFRawStream,
} from "@cantoo/pdf-lib";
import type { PdfAttachmentObject } from "@embedpdf/models";
import {
  ALL_PDF_PERMISSIONS,
  normalisePdfPermissions,
} from "@editor/services/pdfPermissions";
import { getDocumentFacts } from "@editor/services/documentFacts";
import { loadPurview, purviewEnabled } from "@editor/services/purview";

// Reads a portfolio's members from the file's own bytes. The viewer's attachment
// capability only covers the open document, which stops being the portfolio.

const KEY_NAMES = PDFName.of("Names");
const KEY_KIDS = PDFName.of("Kids");
const KEY_EMBEDDED_FILES = PDFName.of("EmbeddedFiles");
const KEY_EF = PDFName.of("EF");
const KEY_F = PDFName.of("F");
const KEY_UF = PDFName.of("UF");
const KEY_DESC = PDFName.of("Desc");
const KEY_SUBTYPE = PDFName.of("Subtype");
const KEY_PARAMS = PDFName.of("Params");
const KEY_SIZE = PDFName.of("Size");
const KEY_CREATION_DATE = PDFName.of("CreationDate");
const KEY_COLLECTION = PDFName.of("Collection");

const MAX_NAME_TREE_DEPTH = 64;

type LoadedPortfolio = {
  doc: PDFDocument;
  specs: Map<string, PDFDict>;
  isPortfolio: boolean;
  isAcrobatSign: boolean;
};

// One entry is enough: the reader works through a single portfolio at a time,
// and holding more would pin their bytes in memory for no benefit.
let cache: { file: File; loaded: Promise<LoadedPortfolio | null> } | null =
  null;

// Every file switch asks whether the document is a portfolio, and most aren't.
// Remembering the answer avoids reparsing; no document bytes are held.
const answers = new WeakMap<File, PdfAttachmentObject[] | null>();

const decodeText = (value: unknown): string | null => {
  if (
    value instanceof PDFString ||
    value instanceof PDFHexString ||
    value instanceof PDFName
  ) {
    return value.decodeText();
  }
  return null;
};

// Name trees are balanced into Kids once they grow, so both shapes must be read.
const collectSpecs = (
  node: PDFDict | undefined,
  into: Map<string, PDFDict>,
  seen: Set<PDFDict> = new Set(),
  depth = 0,
) => {
  if (!node || depth > MAX_NAME_TREE_DEPTH || seen.has(node)) return;
  seen.add(node);

  const names = node.lookupMaybe(KEY_NAMES, PDFArray);
  if (names) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      const name = decodeText(names.lookup(i));
      const spec = names.lookupMaybe(i + 1, PDFDict);
      if (name && spec) {
        into.set(name, spec);
      }
    }
  }

  const kids = node.lookupMaybe(KEY_KIDS, PDFArray);
  if (kids) {
    for (let i = 0; i < kids.size(); i += 1) {
      collectSpecs(kids.lookupMaybe(i, PDFDict), into, seen, depth + 1);
    }
  }
};

const load = async (file: File): Promise<LoadedPortfolio | null> => {
  try {
    const doc = await PDFDocument.load(await file.arrayBuffer(), {
      ignoreEncryption: true,
      throwOnInvalidObject: false,
      updateMetadata: false,
      // Portfolio producers such as Acrobat Sign encrypt with an empty user
      // password; without it the name tree stays encrypted and reads as empty.
      password: "",
    });
    const specs = new Map<string, PDFDict>();
    collectSpecs(
      doc.catalog
        .lookupMaybe(KEY_NAMES, PDFDict)
        ?.lookupMaybe(KEY_EMBEDDED_FILES, PDFDict),
      specs,
    );
    const memberNames = [...specs.keys()];
    const meta = (read: () => string | undefined) => {
      try {
        return read() ?? "";
      } catch {
        return "";
      }
    };
    return {
      doc,
      specs,
      isPortfolio: doc.catalog.get(KEY_COLLECTION) != null,
      isAcrobatSign:
        /acrobat\s*sign/i.test(
          `${meta(() => doc.getCreator())} ${meta(() => doc.getProducer())}`,
        ) ||
        (memberNames.some((name) => /^agreement.*\.pdf$/i.test(name)) &&
          memberNames.some((name) => /^audit\.pdf$/i.test(name))),
    };
  } catch {
    return null;
  }
};

const open = (file: File): Promise<LoadedPortfolio | null> => {
  if (cache?.file !== file) {
    cache = { file, loaded: load(file) };
  }
  return cache.loaded;
};

// PDF date strings are "D:YYYYMMDDHHmmSS" with an optional timezone tail.
const parsePdfDate = (value: string | null): Date | undefined => {
  const match = value?.match(
    /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/,
  );
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(
    Date.UTC(
      Number(year),
      Number(month ?? "1") - 1,
      Number(day ?? "1"),
      Number(hour ?? "0"),
      Number(minute ?? "0"),
      Number(second ?? "0"),
    ),
  );
  return Number.isNaN(date.getTime()) ? undefined : date;
};

const streamOf = (
  loaded: LoadedPortfolio,
  spec: PDFDict,
): PDFRawStream | undefined => {
  try {
    const ef = spec.lookupMaybe(KEY_EF, PDFDict);
    const ref = ef?.get(KEY_F) ?? ef?.get(KEY_UF);
    const stream = ref ? loaded.doc.context.lookup(ref) : undefined;
    return stream instanceof PDFRawStream ? stream : undefined;
  } catch {
    return undefined;
  }
};

/** Members shaped like the viewer's attachment objects; null when not a portfolio. */
export async function readPortfolioMembers(
  file: File,
): Promise<PdfAttachmentObject[] | null> {
  const remembered = answers.get(file);
  if (remembered !== undefined) return remembered;

  // A portfolio carries its members as embedded files; without any there is
  // nothing to list, and no reason to parse the whole document to find out.
  const facts = await getDocumentFacts(file);
  if (facts && facts.attachmentCount === 0) {
    // The reader has moved off any portfolio still parsed here.
    cache = null;
    answers.set(file, null);
    return null;
  }

  if (
    purviewEnabled() &&
    (await (await loadPurview())?.isMicrosoftProtectedPdf(file))
  ) {
    answers.set(file, null);
    return null;
  }

  const loaded = await open(file);
  if (!loaded || !loaded.isPortfolio) {
    // Nothing will ask for this document's bytes again, so drop them rather
    // than pin them until the next file is opened.
    if (cache?.file === file) cache = null;
    answers.set(file, null);
    return null;
  }

  const members: PdfAttachmentObject[] = [];
  let index = 0;
  for (const [name, spec] of loaded.specs) {
    const stream = streamOf(loaded, spec);
    const params = stream?.dict.lookupMaybe(KEY_PARAMS, PDFDict);
    members.push({
      index: index++,
      name,
      description: decodeText(spec.get(KEY_DESC)) ?? "",
      mimeType: decodeText(stream?.dict.get(KEY_SUBTYPE)) ?? "",
      size: params?.lookupMaybe(KEY_SIZE, PDFNumber)?.asNumber(),
      creationDate: parsePdfDate(decodeText(params?.get(KEY_CREATION_DATE))),
      checksum: "",
    });
  }
  members.sort((a, b) => a.name.localeCompare(b.name));
  answers.set(file, members);
  return members;
}

/** Decoded bytes of one member, or null when it can't be read. */
export async function readPortfolioMemberBytes(
  file: File,
  name: string,
): Promise<Uint8Array | null> {
  const loaded = await open(file);
  const spec = loaded?.specs.get(name);
  if (!loaded || !spec) return null;

  try {
    const stream = streamOf(loaded, spec);
    return stream ? decodePDFRawStream(stream).decode() : null;
  } catch {
    return null;
  }
}

export interface AcrobatSignPortfolioPreview {
  file: File;
  /** False when a member could not be included and the panel still needs a route. */
  complete: boolean;
  /** Effective permissions shared by all included members. */
  permissions: number;
  encrypted: boolean;
}

const readMemberAccess = async (bytes: Uint8Array) => {
  try {
    const doc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      throwOnInvalidObject: false,
      updateMetadata: false,
    });
    const encrypt = doc.context.lookup(doc.context.trailerInfo.Encrypt);
    if (!(encrypt instanceof PDFDict)) {
      return { permissions: ALL_PDF_PERMISSIONS, encrypted: false };
    }
    const num = (key: string) =>
      encrypt.lookup(PDFName.of(key), PDFNumber)?.asNumber();
    const permissions = num("P");
    if (permissions === undefined) return { permissions: 0, encrypted: true };
    return {
      permissions: normalisePdfPermissions(permissions, num("R")),
      encrypted: true,
    };
  } catch {
    return { permissions: 0, encrypted: true };
  }
};

// Bound automatic preview work; anything larger falls back to the member panel.
const MAX_PREVIEW_PAGES = 1000;
const MAX_PREVIEW_BYTES = 100 * 1024 * 1024;
const previewCache = new WeakMap<
  File,
  Promise<AcrobatSignPortfolioPreview | null>
>();

const abortError = () => new DOMException("Operation cancelled", "AbortError");
const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw abortError();
};

const decodeWithBudget = (
  raw: PDFRawStream,
  maxBytes: number,
): Uint8Array | null => {
  const stream = decodePDFRawStream(raw);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const chunkBytes = 64 * 1024;
  while (true) {
    const request = Math.min(chunkBytes, maxBytes - total + 1);
    const rawChunk = stream.getBytes(request);
    const chunk =
      rawChunk instanceof Uint8ClampedArray
        ? new Uint8Array(rawChunk)
        : rawChunk.slice();
    if (chunk.length === 0) break;
    total += chunk.length;
    if (total > maxBytes) return null;
    chunks.push(chunk);
    if (chunk.length < request) break;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
};

async function buildPreview(
  file: File,
  signal?: AbortSignal,
): Promise<AcrobatSignPortfolioPreview | null> {
  throwIfAborted(signal);
  const loaded = await open(file);
  if (!loaded) {
    if (cache?.file === file) cache = null;
    return null;
  }
  if (!loaded.isPortfolio) {
    if (cache?.file === file) cache = null;
    answers.set(file, null);
    return null;
  }
  if (!loaded.isAcrobatSign) return null;

  const merged = await PDFDocument.create();
  let permissions = ALL_PDF_PERMISSIONS;
  let encrypted = false;
  let included = 0;
  let omitted = false;
  let totalBytes = 0;
  for (const spec of loaded.specs.values()) {
    throwIfAborted(signal);
    const stream = streamOf(loaded, spec);
    if (!stream) {
      omitted = true;
      continue;
    }
    if (stream.getContentsSize() > MAX_PREVIEW_BYTES - totalBytes) return null;
    try {
      const bytes = decodeWithBudget(stream, MAX_PREVIEW_BYTES - totalBytes);
      if (!bytes) return null;
      totalBytes += bytes.length;
      throwIfAborted(signal);
      const memberAccess = await readMemberAccess(bytes);
      throwIfAborted(signal);
      const member = await PDFDocument.load(bytes, {
        ignoreEncryption: true,
        throwOnInvalidObject: false,
        updateMetadata: false,
        password: "",
      });
      const pageCount = member.getPageCount();
      if (pageCount > MAX_PREVIEW_PAGES - merged.getPageCount()) return null;
      const pages = await merged.copyPages(member, member.getPageIndices());
      throwIfAborted(signal);
      if (pageCount === 0) {
        omitted = true;
        continue;
      }
      for (const page of pages) merged.addPage(page);
      permissions &= memberAccess.permissions;
      encrypted ||= memberAccess.encrypted;
      included += 1;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        throw error;
      // Not a PDF member (or one that needs its own password): skip it.
      omitted = true;
    }
  }
  if (included === 0) return null;

  const bytes = await merged.save();
  throwIfAborted(signal);
  if (cache?.file === file) cache = null;
  return {
    file: new File([bytes as BlobPart], file.name, {
      type: file.type || "application/pdf",
      lastModified: file.lastModified,
    }),
    complete: !omitted && included === loaded.specs.size,
    permissions,
    encrypted,
  };
}

/**
 * Acrobat Sign ships an agreement and its audit trail as PDF members behind a
 * cover page. Returns the members' pages merged in order, without the cover,
 * for a view-only preview; the original file stays untouched.
 */
export function flattenAcrobatSignPortfolio(
  file: File,
  signal?: AbortSignal,
): Promise<AcrobatSignPortfolioPreview | null> {
  const cached = previewCache.get(file);
  if (cached) return cached;
  const promise = buildPreview(file, signal);
  void promise.then(
    () => previewCache.set(file, promise),
    () => undefined,
  );
  return promise;
}
