/**
 * The catalog's XMP metadata packet (ISO 16684-1), read as a DOM for the
 * passes that write properties into it, and written back whole.
 */
import type { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { streamObject } from "@editor/tools/pdfTextEditor/pdfdoc/revision";

export const RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
export const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

/** Fixed by the XMP packet wrapper (ISO 16684-1): every packet header carries this exact id. */
const XMP_PACKET_ID = "W5M0MpCehiHzreSzNTczkc9d";

/**
 * The catalog's metadata packet as its rdf:RDF; null when it has none, and
 * "unreadable" when it is not XML with one. A pass must refuse an unreadable
 * packet rather than replace it, which would drop what it holds.
 */
export async function readMetadata(
  pdf: RawPdf,
  catalog: string,
): Promise<{ num: number; rdf: Element } | null | "unreadable"> {
  const num = pdf.dictRef(catalog, "Metadata");
  if (num === null) return null;
  const data = await pdf.streamData(num);
  const rdf = data ? parsePacket(decodeXml(data)) : null;
  return rdf ? { num, rdf } : "unreadable";
}

function decodeXml(data: Uint8Array): string {
  if (data[0] === 0xfe && data[1] === 0xff)
    return new TextDecoder("utf-16be").decode(data);
  if (data[0] === 0xff && data[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(data);
  return new TextDecoder("utf-8").decode(data);
}

/** The packet's rdf:RDF, or null when it is not XML with one. */
function parsePacket(xml: string): Element | null {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return null;
  return doc.getElementsByTagNameNS(RDF_NS, "RDF")[0] ?? null;
}

export function emptyPacket(): Element {
  const doc = new DOMParser().parseFromString(
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${RDF_NS}"/></x:xmpmeta>`,
    "application/xml",
  );
  return doc.getElementsByTagNameNS(RDF_NS, "RDF")[0];
}

/**
 * The metadata stream object holding the packet `rdf` belongs to, re-wrapped
 * in a fresh xpacket header and trailer: the parser keeps neither the
 * original's padding nor anything outside its root. Unfiltered, because
 * PDF/A forbids a filter on the metadata stream.
 */
export function metadataStream(rdf: Element): Uint8Array {
  const root = rdf.ownerDocument.documentElement;
  const body = new XMLSerializer().serializeToString(root);
  const packet = `<?xpacket begin="\uFEFF" id="${XMP_PACKET_ID}"?>\n${body}\n<?xpacket end="w"?>`;
  return streamObject(
    "<< /Type /Metadata /Subtype /XML >>",
    new TextEncoder().encode(packet),
  );
}

export function descriptions(rdf: Element): Element[] {
  return Array.from(rdf.children).filter(
    (el) => el.namespaceURI === RDF_NS && el.localName === "Description",
  );
}

/** A property written either as an attribute of a description or as its child. */
export function propertyValue(
  description: Element,
  ns: string,
  name: string,
): string | null {
  const attribute = description.getAttributeNS(ns, name);
  if (attribute !== null) return attribute;
  const child = Array.from(description.children).find(
    (el) => el.namespaceURI === ns && el.localName === name,
  );
  return child?.textContent ?? null;
}

/** Every description in one packet must share its rdf:about (ISO 16684-1 7.4). */
export function newDescription(rdf: Element): Element {
  const about = descriptions(rdf)[0]?.getAttributeNS(RDF_NS, "about") ?? "";
  const description = rdf.ownerDocument.createElementNS(
    RDF_NS,
    "rdf:Description",
  );
  description.setAttributeNS(RDF_NS, "rdf:about", about);
  rdf.append(description);
  return description;
}

/** Removes the descriptions left with no property. */
export function dropEmptyDescriptions(rdf: Element): void {
  for (const description of descriptions(rdf)) {
    if (isEmpty(description)) description.remove();
  }
}

function isEmpty(description: Element): boolean {
  if (description.children.length > 0) return false;
  return Array.from(description.attributes).every(
    (attribute) =>
      attribute.namespaceURI === XMLNS_NS ||
      (attribute.namespaceURI === RDF_NS && attribute.localName === "about"),
  );
}

export function textElement(
  rdf: Element,
  ns: string,
  qualifiedName: string,
  text: string,
): Element {
  const el = rdf.ownerDocument.createElementNS(ns, qualifiedName);
  el.textContent = text;
  return el;
}

export function rdfChild(rdf: Element, localName: string): Element {
  return rdf.ownerDocument.createElementNS(RDF_NS, `rdf:${localName}`);
}
