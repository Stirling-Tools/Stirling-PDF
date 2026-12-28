import type { ImagePages } from "@editor/components/viewer/nonpdf/ImageStage";
import { imageMimeType } from "@editor/components/viewer/nonpdf/imagePages";
import { readFileAsArrayBuffer } from "@editor/components/viewer/nonpdf/readFileAsArrayBuffer";
import {
  readEntry,
  readZip,
} from "@editor/components/viewer/nonpdf/zipEntries";

/** Null for a RAR, which needs the backend. Goes by content: many .cbr files are ZIPs. */
export async function readComicPages(file: File): Promise<ImagePages | null> {
  const [p, k] = new Uint8Array(await readFileAsArrayBuffer(file.slice(0, 2)));
  if (p !== 0x50 || k !== 0x4b) return null; // "PK"
  const { entries } = await readZip(file);
  const pages = entries.filter(({ path }) => imageMimeType(path));
  return {
    count: pages.length,
    load: (index) => readEntry(pages[index], imageMimeType(pages[index].path)),
  };
}
