import type { PDFDict, PDFDocument, PDFRawStream } from "@cantoo/pdf-lib";
import type { PdfAttachmentObject } from "@embedpdf/models";

import { getDocumentFacts } from "@editor/services/documentFacts";

// Reads a portfolio's members from the file's own bytes. The viewer's attachment
// capability only covers the open document, which stops being the portfolio.

type PdfLib = typeof import("@cantoo/pdf-lib");
type PortfolioKeys = {
  names: import("@cantoo/pdf-lib").PDFName;
  kids: import("@cantoo/pdf-lib").PDFName;
  embeddedFiles: import("@cantoo/pdf-lib").PDFName;
  ef: import("@cantoo/pdf-lib").PDFName;
  f: import("@cantoo/pdf-lib").PDFName;
  uf: import("@cantoo/pdf-lib").PDFName;
  desc: import("@cantoo/pdf-lib").PDFName;
  subtype: import("@cantoo/pdf-lib").PDFName;
  params: import("@cantoo/pdf-lib").PDFName;
  size: import("@cantoo/pdf-lib").PDFName;
  creationDate: import("@cantoo/pdf-lib").PDFName;
  collection: import("@cantoo/pdf-lib").PDFName;
};
let pdfLibPromise: Promise<{ lib: PdfLib; keys: PortfolioKeys }> | null = null;

/** Loaded once a document actually has embedded files; most have none. */
function loadPdfLib(): Promise<{ lib: PdfLib; keys: PortfolioKeys }> {
  pdfLibPromise ??= import("@cantoo/pdf-lib").then((lib) => ({
    lib,
    keys: {
      names: lib.PDFName.of("Names"),
      kids: lib.PDFName.of("Kids"),
      embeddedFiles: lib.PDFName.of("EmbeddedFiles"),
      ef: lib.PDFName.of("EF"),
      f: lib.PDFName.of("F"),
      uf: lib.PDFName.of("UF"),
      desc: lib.PDFName.of("Desc"),
      subtype: lib.PDFName.of("Subtype"),
      params: lib.PDFName.of("Params"),
      size: lib.PDFName.of("Size"),
      creationDate: lib.PDFName.of("CreationDate"),
      collection: lib.PDFName.of("Collection"),
    },
  }));
  return pdfLibPromise;
}

const MAX_NAME_TREE_DEPTH = 64;

type LoadedPortfolio = {
  lib: PdfLib;
  keys: PortfolioKeys;
  doc: PDFDocument;
  specs: Map<string, PDFDict>;
  isPortfolio: boolean;
};

// One entry is enough: the reader works through a single portfolio at a time,
// and holding more would pin their bytes in memory for no benefit.
let cache: { file: File; loaded: Promise<LoadedPortfolio | null> } | null =
  null;

// Every file switch asks whether the document is a portfolio, and most aren't.
// Remembering the answer avoids reparsing; no document bytes are held.
const answers = new WeakMap<File, PdfAttachmentObject[] | null>();

const decodeText = (lib: PdfLib, value: unknown): string | null => {
  if (
    value instanceof lib.PDFString ||
    value instanceof lib.PDFHexString ||
    value instanceof lib.PDFName
  ) {
    return value.decodeText();
  }
  return null;
};

// Name trees are balanced into Kids once they grow, so both shapes must be read.
const collectSpecs = (
  node: PDFDict | undefined,
  into: Map<string, PDFDict>,
  lib: PdfLib,
  keys: PortfolioKeys,
  seen: Set<PDFDict> = new Set(),
  depth = 0,
) => {
  if (!node || depth > MAX_NAME_TREE_DEPTH || seen.has(node)) return;
  seen.add(node);

  const names = node.lookupMaybe(keys.names, lib.PDFArray);
  if (names) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      const name = decodeText(lib, names.lookup(i));
      const spec = names.lookupMaybe(i + 1, lib.PDFDict);
      if (name && spec) {
        into.set(name, spec);
      }
    }
  }

  const kids = node.lookupMaybe(keys.kids, lib.PDFArray);
  if (kids) {
    for (let i = 0; i < kids.size(); i += 1) {
      collectSpecs(
        kids.lookupMaybe(i, lib.PDFDict),
        into,
        lib,
        keys,
        seen,
        depth + 1,
      );
    }
  }
};

const load = async (file: File): Promise<LoadedPortfolio | null> => {
  try {
    const { lib, keys } = await loadPdfLib();
    const doc = await lib.PDFDocument.load(await file.arrayBuffer(), {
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
        .lookupMaybe(keys.names, lib.PDFDict)
        ?.lookupMaybe(keys.embeddedFiles, lib.PDFDict),
      specs,
      lib,
      keys,
    );
    return {
      lib,
      keys,
      doc,
      specs,
      isPortfolio: doc.catalog.get(keys.collection) != null,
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
  const { lib, keys } = loaded;
  const ef = spec.lookupMaybe(keys.ef, lib.PDFDict);
  const ref = ef?.get(keys.f) ?? ef?.get(keys.uf);
  const stream = ref ? loaded.doc.context.lookup(ref) : undefined;
  return stream instanceof lib.PDFRawStream ? stream : undefined;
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

  const loaded = await open(file);
  if (!loaded || !loaded.isPortfolio) {
    // Nothing will ask for this document's bytes again, so drop them rather
    // than pin them until the next file is opened.
    if (cache?.file === file) cache = null;
    answers.set(file, null);
    return null;
  }

  const { lib, keys } = loaded;
  const members: PdfAttachmentObject[] = [];
  let index = 0;
  for (const [name, spec] of loaded.specs) {
    const stream = streamOf(loaded, spec);
    const params = stream?.dict.lookupMaybe(keys.params, lib.PDFDict);
    members.push({
      index: index++,
      name,
      description: decodeText(lib, spec.get(keys.desc)) ?? "",
      mimeType: decodeText(lib, stream?.dict.get(keys.subtype)) ?? "",
      size: params?.lookupMaybe(keys.size, lib.PDFNumber)?.asNumber(),
      creationDate: parsePdfDate(
        decodeText(lib, params?.get(keys.creationDate)),
      ),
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
    return stream ? loaded.lib.decodePDFRawStream(stream).decode() : null;
  } catch {
    return null;
  }
}
