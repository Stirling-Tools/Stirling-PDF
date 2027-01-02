/**
 * Read and write the document title as PDF/UA asks for it (ISO 14289-1 7.1):
 * XMP dc:title, which conformance is checked against; the Info dictionary's
 * /Title, which older readers show; and the catalog's /ViewerPreferences
 * /DisplayDocTitle, so a reader's window shows the title, not the file name.
 */
import {
  RawPdf,
  indirectRef,
  setDictEntry,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  appendRevision,
  isAllocatableObjectNumber,
  plainObject,
  unusedObjectNumber,
  type RevisionObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/revision";
import { encodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";
import {
  RDF_NS,
  XMLNS_NS,
  descriptions,
  dropEmptyDescriptions,
  emptyPacket,
  metadataStream,
  newDescription,
  rdfChild,
  readMetadata,
  textElement,
} from "@editor/tools/pdfTextEditor/pdfdoc/xmpPacket";

const DC_NS = "http://purl.org/dc/elements/1.1/";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

/** Thrown when the title cannot be written. */
export class DocumentTitleError extends Error {
  constructor(reason: string) {
    super(`Could not write the document title: ${reason}`);
    this.name = "DocumentTitleError";
  }
}

export interface FileTitleSettings {
  /** The XMP dc:title's default entry; null when there is none. */
  xmpTitle: string | null;
  /** /ViewerPreferences /DisplayDocTitle is true. */
  displayed: boolean;
  /** False when applyDocumentTitle would refuse the file. */
  writable: boolean;
}

export async function readTitleSettings(
  pdf: RawPdf,
): Promise<FileTitleSettings> {
  const catalog = pdf.objectBody(pdf.rootNum);
  if (!catalog) return { xmpTitle: null, displayed: false, writable: false };
  const metadata = await readMetadata(pdf, catalog);
  const readable = metadata !== "unreadable";
  return {
    xmpTitle: readable && metadata ? defaultTitle(metadata.rdf) : null,
    displayed: displaysTitle(pdf, catalog),
    // appendRevision refuses a file without a usable cross-reference section.
    writable:
      readable &&
      !pdf.encrypted &&
      pdf.startXref >= 0 &&
      infoDictionary(pdf) !== "unreadable",
  };
}

/**
 * `bytes` titled `title` in both the Info dictionary and the XMP packet, with
 * /DisplayDocTitle true, as an appended revision. The rest of both is kept.
 * Throws DocumentTitleError when the file is encrypted, whose strings this
 * cannot encrypt, or its catalog, Info dictionary or metadata cannot be read:
 * rewriting what this cannot read would drop what it holds.
 */
export async function applyDocumentTitle(
  bytes: Uint8Array,
  title: string,
): Promise<Uint8Array> {
  const pdf = await RawPdf.parse(bytes);
  if (!pdf) throw new DocumentTitleError("the file could not be read");
  if (pdf.encrypted) throw new DocumentTitleError("the file is encrypted");
  const original = pdf.objectBody(pdf.rootNum);
  if (!original)
    throw new DocumentTitleError("the file's catalog cannot be read");
  const metadata = await readMetadata(pdf, original);
  if (metadata === "unreadable")
    throw new DocumentTitleError("the file's metadata cannot be read");
  const info = infoDictionary(pdf);
  if (info === "unreadable")
    throw new DocumentTitleError("the file's Info dictionary cannot be read");

  let nextNum = unusedObjectNumber(pdf, new Map());
  const allocate = (): number => {
    if (nextNum === null) {
      throw new DocumentTitleError("the file cannot be extended");
    }
    const num = nextNum;
    nextNum = isAllocatableObjectNumber(num + 1) ? num + 1 : null;
    return num;
  };
  const objects: RevisionObject[] = [];

  const infoNum = info?.num ?? allocate();
  const infoBody = setDictEntry(
    info?.body ?? "<< >>",
    "Title",
    encodeTextString(title),
  );
  if (!infoBody)
    throw new DocumentTitleError("the file's Info dictionary cannot be read");
  objects.push({ num: infoNum, body: plainObject(infoBody) });

  const rdf = metadata?.rdf ?? emptyPacket();
  writeTitle(rdf, title);
  const metadataNum = metadata?.num ?? allocate();
  objects.push({ num: metadataNum, body: metadataStream(rdf) });

  let catalog: string | null = original;
  if (!metadata) {
    catalog = setDictEntry(catalog, "Metadata", indirectRef(pdf, metadataNum));
  }
  if (catalog && !displaysTitle(pdf, catalog)) {
    const prefsNum = pdf.dictRef(catalog, "ViewerPreferences");
    if (prefsNum !== null) {
      const prefs = pdf.objectBody(prefsNum);
      const updated = prefs && setDictEntry(prefs, "DisplayDocTitle", "true");
      if (!updated)
        throw new DocumentTitleError(
          "the file's viewer preferences cannot be read",
        );
      objects.push({ num: prefsNum, body: plainObject(updated) });
    } else {
      const inline = pdf.valueSpan(catalog, "ViewerPreferences")?.text;
      // A null value is the same as no entry (ISO 32000-1 7.3.9).
      const updated = setDictEntry(
        inline === undefined || inline === "null" ? "<< >>" : inline,
        "DisplayDocTitle",
        "true",
      );
      catalog = updated && setDictEntry(catalog, "ViewerPreferences", updated);
    }
  }
  if (!catalog) throw new DocumentTitleError("the catalog is not a dictionary");
  if (catalog !== original) {
    objects.push({ num: pdf.rootNum, body: plainObject(catalog) });
  }

  const out = appendRevision(pdf, objects, infoNum);
  if (!out) throw new DocumentTitleError("the file cannot be extended");
  return out;
}

/** The trailer's /Info; null when it names none, "unreadable" when this cannot read the one it names. */
function infoDictionary(
  pdf: RawPdf,
): { num: number; body: string } | null | "unreadable" {
  if (pdf.infoNum === null) return null;
  const body = pdf.objectBody(pdf.infoNum);
  return body?.trimStart().startsWith("<<")
    ? { num: pdf.infoNum, body }
    : "unreadable";
}

function displaysTitle(pdf: RawPdf, catalog: string): boolean {
  const prefs = pdf.resolve(catalog, "ViewerPreferences");
  return !!prefs && pdf.valueSpan(prefs, "DisplayDocTitle")?.text === "true";
}

/** The dc:title entry for the default language, else its first. */
function defaultTitle(rdf: Element): string | null {
  const items = Array.from(rdf.getElementsByTagNameNS(DC_NS, "title")).flatMap(
    (title) => Array.from(title.getElementsByTagNameNS(RDF_NS, "li")),
  );
  const item =
    items.find((li) => li.getAttributeNS(XML_NS, "lang") === "x-default") ??
    items[0];
  return item?.textContent?.trim() || null;
}

/**
 * Replaces dc:title, every language of it, with `title` as the default: the
 * other languages would no longer translate it. Written where the old one was,
 * so the packet keeps its shape.
 */
function writeTitle(rdf: Element, title: string): void {
  let holder: Element | null = null;
  for (const description of descriptions(rdf)) {
    description.removeAttributeNS(DC_NS, "title");
    for (const old of Array.from(description.children)) {
      if (old.namespaceURI !== DC_NS || old.localName !== "title") continue;
      holder ??= description;
      old.remove();
    }
  }
  if (!holder) {
    holder = newDescription(rdf);
    holder.setAttributeNS(XMLNS_NS, "xmlns:dc", DC_NS);
  }
  const item = textElement(rdf, RDF_NS, "rdf:li", title);
  item.setAttributeNS(XML_NS, "xml:lang", "x-default");
  const alt = rdfChild(rdf, "Alt");
  alt.append(item);
  const element = rdf.ownerDocument.createElementNS(DC_NS, "dc:title");
  element.append(alt);
  holder.append(element);
  dropEmptyDescriptions(rdf);
}
