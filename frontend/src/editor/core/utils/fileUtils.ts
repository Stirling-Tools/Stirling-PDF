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
  | "spreadsheet"
  | "json"
  | "xml"
  | "text"
  | "markdown"
  | "html"
  | "comic"
  | "archive"
  | "document"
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

/**
 * How the viewer renders each extension. `document` formats have no browser
 * renderer: the backend lays them out as a PDF, so every extension listed there
 * needs a to-PDF entry in CONVERSION_MATRIX.
 *
 * Only list a format that some tool reads or produces: opening a file nothing
 * else in the app can work with is a dead end.
 */
const VIEWER_EXTENSIONS: Record<
  Exclude<NonPdfFileType, "unknown">,
  readonly string[]
> = {
  image: [...IMAGE_EXTENSIONS],
  csv: ["csv", "tsv"],
  spreadsheet: ["xlsx", "xls", "ods"],
  json: ["json", "jsonl"],
  xml: ["xml"],
  text: ["txt", "text", "log", "js"],
  markdown: ["md", "markdown"],
  html: ["html", "htm", "xhtml"],
  comic: ["cbz", "cbr"],
  archive: ["zip"],
  document: [
    "docx",
    "doc",
    "odt",
    "rtf",
    "pptx",
    "ppt",
    "odp",
    "epub",
    "mobi",
    "azw3",
    "fb2",
    "eml",
    "msg",
  ],
};

const EXTENSION_TO_VIEWER = new Map<string, NonPdfFileType>(
  (
    Object.entries(VIEWER_EXTENSIONS) as [NonPdfFileType, readonly string[]][]
  ).flatMap(([type, extensions]) =>
    extensions.map((ext): [string, NonPdfFileType] => [ext, type]),
  ),
);

/** All file extensions that the built-in viewer can render. */
export const VIEWER_SUPPORTED_EXTENSIONS: string[] = [
  "pdf",
  ...EXTENSION_TO_VIEWER.keys(),
];

/**
 * Whether a file of this name can have a picture as its thumbnail. Documents and
 * data files show their type icon instead.
 */
export function supportsThumbnail(name: string): boolean {
  const extension = detectFileExtension(name);
  const viewer = EXTENSION_TO_VIEWER.get(extension);
  return extension === "pdf" || viewer === "image" || viewer === "comic";
}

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

  return (
    (name && EXTENSION_TO_VIEWER.get(detectFileExtension(name))) || "unknown"
  );
}
