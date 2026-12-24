import {
  TOOL_FORMATS,
  TOOL_FORMAT_EXTENSIONS,
  type ToolFormat,
} from "@editor/types/toolIO";
import type { StirlingFileStub } from "@editor/types/fileContext";

/**
 * Consolidated file size formatting utility
 */
export function formatFileSize(bytes: number): string {
  if (!(bytes >= 0)) return ""; // unknown size, e.g. -1 from the PDF
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("File could not be read as a data URL"));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Get file date as string
 */
export function getFileDate(file: File | { lastModified: number }): string {
  if (file.lastModified) {
    return new Date(file.lastModified).toLocaleString();
  }
  return "Unknown";
}

/**
 * Get file size as string (legacy method for backward compatibility)
 */
export function getFileSize(file: File | { size: number }): string {
  if (!file.size) return "Unknown";
  return formatFileSize(file.size);
}

/**
 * Detects and normalizes file extension from filename
 * @param filename - The filename to extract extension from
 * @returns Normalized file extension in lowercase, empty string if no extension
 */
export function detectFileExtension(filename: string): string {
  if (!filename || typeof filename !== "string") return "";

  const parts = filename.split(".");
  // If there's no extension (no dots or only one part), return empty string
  if (parts.length <= 1) return "";

  // Get the last part (extension) in lowercase
  let extension = parts[parts.length - 1].toLowerCase();

  // Normalize common extension variants
  if (extension === "jpeg") extension = "jpg";

  return extension;
}

/**
 * Common MIME type to file extension mapping, used to name tool outputs from
 * the response content type so the filename always matches the actual content.
 */
const MIME_TYPE_TO_EXTENSION: Record<string, string> = {
  "application/pdf": "pdf",
  "application/zip": "zip",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/tiff": "tif",
  "image/bmp": "bmp",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/json": "json",
};

/**
 * Maps a MIME type to a file extension (without the leading dot).
 * Parameters (e.g. "application/pdf; charset=binary") and casing are ignored.
 * Returns "" when the MIME type is not mapped.
 */
export function mimeTypeToExtension(mimeType: string): string {
  if (!mimeType || typeof mimeType !== "string") return "";
  const base = mimeType.split(";")[0].trim().toLowerCase();
  return MIME_TYPE_TO_EXTENSION[base] ?? "";
}

/**
 * Reverse of {@link mimeTypeToExtension}: the MIME type a known extension
 * stands for. Returns "" for unknown extensions. Used so a File built from
 * signature-detected content carries the MIME type of the actual content
 * instead of a generic response header (e.g. "application/octet-stream"
 * set by a proxy).
 */
const EXTENSION_TO_MIME_TYPE: Record<string, string> = Object.fromEntries(
  Object.entries(MIME_TYPE_TO_EXTENSION).map(([mime, ext]) => [ext, mime]),
);

export function extensionToMimeType(extension: string): string {
  if (!extension || typeof extension !== "string") return "";
  const key = extension.toLowerCase();
  return Object.prototype.hasOwnProperty.call(EXTENSION_TO_MIME_TYPE, key)
    ? EXTENSION_TO_MIME_TYPE[key]
    : "";
}

/**
 * Leading byte signatures ("magic bytes") for the formats in
 * MIME_TYPE_TO_EXTENSION that have a fixed prefix.
 */
const FILE_SIGNATURES: readonly {
  signature: readonly number[];
  extension: string;
}[] = [
  { signature: [0x25, 0x50, 0x44, 0x46], extension: "pdf" }, // "%PDF"
  { signature: [0x50, 0x4b, 0x03, 0x04], extension: "zip" }, // "PK\x03\x04"
  { signature: [0xff, 0xd8, 0xff], extension: "jpg" }, // JPEG start of image
  {
    signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    extension: "png",
  },
];

/**
 * Detects a file extension from a blob's leading bytes, for responses whose
 * Content-Type is missing or generic (e.g. "application/octet-stream" set by
 * a proxy) and so cannot be trusted to describe the actual content.
 * Returns "" when no known signature matches or the blob cannot be read.
 */
export async function detectExtensionFromSignature(
  blob: Blob,
): Promise<string> {
  try {
    const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    for (const { signature, extension } of FILE_SIGNATURES) {
      if (signature.every((byte, i) => header[i] === byte)) return extension;
    }
  } catch {
    // Unreadable blob: no signature to detect.
  }
  return "";
}

/**
 * Removes the file extension from a filename
 * @param filename - The filename to process
 * @param options - Options for processing
 * @param options.preserveCase - If true, preserves original case. If false (default), converts to lowercase
 * @returns Filename without extension
 * @example
 * getFilenameWithoutExtension('document.pdf') // 'document'
 * getFilenameWithoutExtension('my.file.name.txt') // 'my.file.name'
 * getFilenameWithoutExtension('REPORT.PDF', { preserveCase: true }) // 'REPORT'
 */
export function getFilenameWithoutExtension(
  filename: string,
  options: { preserveCase?: boolean } = {},
): string {
  if (!filename || typeof filename !== "string") return "";

  const { preserveCase = false } = options;
  const withoutExtension = filename.replace(/\.[^.]+$/, "");

  return preserveCase ? withoutExtension : withoutExtension.toLowerCase();
}

/**
 * Splits a filename into its base and extension, keeping the dot on the
 * extension so `base + extension` round-trips. A name with no extension (or a
 * leading-dot name like ".env") gets an empty extension.
 * @example splitFileName('report.pdf') // ['report', '.pdf']
 */
export function splitFileName(name: string): [string, string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

/** Characters Windows/macOS reject in a filename, which is also what a download saves as. */
export const ILLEGAL_FILE_NAME_CHARS = /[\\/:*?"<>|]/;

/**
 * Checks if a file is a PDF based on extension and MIME type
 * @param file - File or file-like object with name and type properties
 * @returns true if the file appears to be a PDF
 */
export function isPdfFile(
  file: { name?: string; type?: string } | File | Blob | null | undefined,
): boolean {
  if (!file) return false;

  const name = "name" in file ? file.name : undefined;
  const type = file.type;

  // Check MIME type first (most reliable)
  if (type === "application/pdf") return true;

  // Check file extension as fallback
  if (name) {
    const ext = detectFileExtension(name);
    if (ext === "pdf") return true;
  }

  return false;
}

/**
 * Uses FileContext's detected password protection when present; no file bytes are read.
 * Multiple categories can match (for example DOCX is both WORD and EBOOK); unknown files match none.
 */
export function getFileFormats(
  file: Pick<StirlingFileStub, "name" | "type" | "processedFile">,
): ToolFormat[] {
  if (file.processedFile?.isEncrypted) return ["PDF_ENCRYPTED"];
  if (isPdfFile(file)) return ["PDF"];
  const extension = detectFileExtension(file.name);
  return TOOL_FORMATS.filter((format) => {
    const extensions: readonly string[] = TOOL_FORMAT_EXTENSIONS[format];
    return extensions.includes(extension);
  });
}

export type NonPdfFileType =
  | "image"
  | "csv"
  | "json"
  | "text"
  | "markdown"
  | "html"
  | "unknown";

export const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "bmp",
  "svg",
  "tiff",
  "tif",
  "webp",
]);
const CSV_EXTENSIONS = new Set(["csv", "tsv"]);
const JSON_EXTENSIONS = new Set(["json"]);
const TEXT_EXTENSIONS = new Set(["txt"]);
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"]);
const HTML_EXTENSIONS = new Set(["html", "htm"]);

/** All file extensions that the built-in viewer can render. */
export const VIEWER_SUPPORTED_EXTENSIONS: string[] = [
  "pdf",
  ...IMAGE_EXTENSIONS,
  ...CSV_EXTENSIONS,
  ...JSON_EXTENSIONS,
  ...TEXT_EXTENSIONS,
  ...MARKDOWN_EXTENSIONS,
  ...HTML_EXTENSIONS,
];

/**
 * Detects the non-PDF file type category for viewer routing.
 * Returns 'unknown' for PDFs or unrecognized formats.
 */
export function detectNonPdfFileType(
  file: { name?: string; type?: string } | File | null | undefined,
): NonPdfFileType {
  if (!file) return "unknown";

  const name = "name" in file ? file.name : undefined;
  const mimeType = file.type ?? "";

  // Check MIME type first
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType === "text/csv") return "csv";
  if (mimeType === "text/tab-separated-values") return "csv";
  if (mimeType === "application/json") return "json";
  if (mimeType === "text/html") return "html";
  if (mimeType === "text/markdown") return "markdown";

  // Fall back to extension
  if (name) {
    const ext = detectFileExtension(name);
    if (IMAGE_EXTENSIONS.has(ext)) return "image";
    if (CSV_EXTENSIONS.has(ext)) return "csv";
    if (JSON_EXTENSIONS.has(ext)) return "json";
    if (MARKDOWN_EXTENSIONS.has(ext)) return "markdown";
    if (TEXT_EXTENSIONS.has(ext)) return "text";
    if (HTML_EXTENSIONS.has(ext)) return "html";
  }

  return "unknown";
}
