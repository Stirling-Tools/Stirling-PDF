import React from "react";
import { FileDocIcon } from "@editor/components/shared/FileDocIcon";
import type { FileDocVariant } from "@editor/components/shared/FileDocIcon";
import { detectFileExtension } from "@editor/utils/fileUtils";

export const SPREADSHEET_EXTS = new Set(["csv", "tsv", "xls", "xlsx", "ods"]);
export const DOC_EXTS = new Set([
  "md",
  "markdown",
  "txt",
  "doc",
  "docx",
  "odt",
  "rtf",
  "ppt",
  "pptx",
  "odp",
  "epub",
  "mobi",
  "azw3",
  "fb2",
  "eml",
  "msg",
]);
export const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "tiff",
  "tif",
]);
export const ARCHIVE_EXTS = new Set([
  "zip",
  "tar",
  "gz",
  "rar",
  "7z",
  "cbz",
  "cbr",
]);
export const CODE_EXTS = new Set([
  "js",
  "ts",
  "jsx",
  "tsx",
  "html",
  "htm",
  "css",
  "json",
  "jsonl",
  "xml",
  "yaml",
  "yml",
]);

type FileLike = Pick<File, "name"> & { type?: string };

export function getFileDocVariant(ext: string, mime = ""): FileDocVariant {
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (
    SPREADSHEET_EXTS.has(ext) ||
    mime.includes("spreadsheet") ||
    mime === "text/csv"
  )
    return "spreadsheet";
  if (
    DOC_EXTS.has(ext) ||
    mime === "text/markdown" ||
    mime === "text/plain" ||
    mime.includes("word") ||
    mime.includes("opendocument.text")
  )
    return "doc";
  if (IMAGE_EXTS.has(ext) || mime.startsWith("image/")) return "image";
  if (ARCHIVE_EXTS.has(ext) || mime.includes("zip") || mime.includes("archive"))
    return "archive";
  if (
    CODE_EXTS.has(ext) ||
    mime.includes("javascript") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    mime === "text/html"
  )
    return "code";
  return "generic";
}

export function getFileTypeIcon(
  file: FileLike,
  size: number | string = "2rem",
): React.ReactElement {
  const name = (file?.name ?? "").toLowerCase();
  const mime = (file?.type ?? "").toLowerCase();
  const ext = detectFileExtension(name);
  return (
    <FileDocIcon
      variant={getFileDocVariant(ext, mime)}
      // `size` is the page's width, and the page spans 16 of the frame's 24 units.
      size={typeof size === "number" ? size * 1.5 : `calc(${size} * 1.5)`}
    />
  );
}
