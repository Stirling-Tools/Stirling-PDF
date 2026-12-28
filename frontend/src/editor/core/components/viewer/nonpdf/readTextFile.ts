import { readFileAsArrayBuffer } from "@editor/components/viewer/nonpdf/readFileAsArrayBuffer";

function sniffBom(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/**
 * Decodes by byte-order mark, then UTF-8, then Windows-1252, which older Excel
 * and Notepad exports use and which `File.text()` would fill with U+FFFD.
 */
export function decodeText(bytes: Uint8Array): string {
  const bom = sniffBom(bytes);
  if (bom) return new TextDecoder(bom).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export async function readTextFile(file: Blob): Promise<string> {
  return decodeText(new Uint8Array(await readFileAsArrayBuffer(file)));
}
