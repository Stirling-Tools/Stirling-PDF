/**
 * Read and write each page's /Tabs /S (ISO 32000-1 12.5), which has readers
 * tab through a page's annotations in structure order, as PDF/UA requires of
 * every page with annotations (ISO 14289-1 7.18.3). Every page gets it, so a
 * page that gains annotations later already tabs in order.
 */
import { RawPdf, setDictEntry } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  appendRevision,
  plainObject,
  type RevisionObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/revision";

/** Thrown when the tab order cannot be written. */
export class TabOrderError extends Error {
  constructor(reason: string) {
    super(`Could not set the tab order: ${reason}`);
    this.name = "TabOrderError";
  }
}

export interface FileTabOrder {
  /** Every page has /Tabs /S. */
  followsStructure: boolean;
  /** False when applyStructureTabOrder would refuse the file. */
  writable: boolean;
}

export function readTabOrder(pdf: RawPdf): FileTabOrder {
  const pages = pdf.pageNumbers();
  return {
    followsStructure:
      pages.length > 0 && pages.every((num) => tabsByStructure(pdf, num)),
    // appendRevision refuses a file without a usable cross-reference section.
    writable: !pdf.encrypted && pdf.startXref >= 0 && pages.length > 0,
  };
}

/**
 * `bytes` with /Tabs /S on every page, as an appended revision; `bytes` itself
 * when every page has it already. Throws TabOrderError when the file is
 * encrypted, since a page moved out of an object stream would carry strings
 * readers then try to decrypt, or a page cannot be read.
 */
export async function applyStructureTabOrder(
  bytes: Uint8Array,
): Promise<Uint8Array> {
  const pdf = await RawPdf.parse(bytes);
  if (!pdf) throw new TabOrderError("the file could not be read");
  if (pdf.encrypted) throw new TabOrderError("the file is encrypted");
  const pages = pdf.pageNumbers();
  if (pages.length === 0)
    throw new TabOrderError("the file's pages cannot be read");

  const objects: RevisionObject[] = [];
  for (const num of pages) {
    const body = pdf.objectBody(num);
    if (body && pdf.dictName(body, "Tabs") === "S") continue;
    const updated = body && setDictEntry(body, "Tabs", "/S");
    if (!updated) throw new TabOrderError(`page object ${num} cannot be read`);
    objects.push({ num, body: plainObject(updated) });
  }
  if (objects.length === 0) return bytes;
  const out = appendRevision(pdf, objects);
  if (!out) throw new TabOrderError("the file cannot be extended");
  return out;
}

function tabsByStructure(pdf: RawPdf, pageNum: number): boolean {
  const body = pdf.objectBody(pageNum);
  return !!body && pdf.dictName(body, "Tabs") === "S";
}
