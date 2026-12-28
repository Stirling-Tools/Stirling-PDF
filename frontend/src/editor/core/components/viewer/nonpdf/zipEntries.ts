import type JSZip from "jszip";
import type { JSZipObject } from "jszip";
import { readFileAsArrayBuffer } from "@editor/components/viewer/nonpdf/readFileAsArrayBuffer";

/** Entries above this stay closed: inflating one could exhaust the tab's memory. */
export const MAX_ENTRY_BYTES = 200 * 1024 * 1024;

export interface ZipEntry {
  path: string;
  size: number;
  object: JSZipObject;
}

/** JSZip keeps the declared size on an undocumented field. */
const declaredSize = (object: JSZipObject): number =>
  (object as JSZipObject & { _data?: { uncompressedSize?: number } })._data
    ?.uncompressedSize ?? 0;

const isClutter = (path: string) =>
  /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|\._)/.test(path);

/** Files in natural order, so page 2 comes before page 10. */
export async function readZip(
  file: Blob,
): Promise<{ zip: JSZip; entries: ZipEntry[] }> {
  const { default: JSZipClass } = await import("jszip");
  const zip = await JSZipClass.loadAsync(await readFileAsArrayBuffer(file));
  const entries = Object.values(zip.files)
    .filter((object) => !object.dir && !isClutter(object.name))
    .map((object) => ({
      path: object.name,
      size: declaredSize(object),
      object,
    }))
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  return { zip, entries };
}

export async function readEntry(
  { path, size, object }: ZipEntry,
  type = "",
): Promise<File> {
  if (size > MAX_ENTRY_BYTES) throw new Error("The entry is too large to open");
  const bytes = await object.async("arraybuffer");
  return new File([bytes], path.slice(path.lastIndexOf("/") + 1), { type });
}
