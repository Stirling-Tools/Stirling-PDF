/**
 * Read a file's classification labels from the PDF metadata the classify policy
 * writes (the `StirlingPDFClassification` Info-dict key). Loading PDF bytes is
 * expensive, so callers read once and cache the result on the file's stub
 * (`classificationLabels`); the Files sidebar then groups by label without
 * re-reading. Returns null for non-PDF / oversized / unclassified files.
 */

import { fileStorage } from "@editor/services/fileStorage";
import { extractPDFMetadata } from "@editor/services/pdfMetadataService";
import type { StirlingFileStub } from "@editor/types/fileContext";

export const CLASSIFICATION_METADATA_KEY = "StirlingPDFClassification";

/** Cap the auto-read by size — never pull a multi-GB file into memory for a label. */
const MAX_READ_BYTES = 25 * 1024 * 1024;

/** Fast negative probe before loading pdf.js: the Info dictionary entry is a
 *  literal name unless it lives in an object stream, in which case fall back to
 *  the full metadata read. */
function mayCarryClassification(bytes: ArrayBuffer, fileSize: number): boolean {
  if (fileSize > MAX_READ_BYTES) return true;
  const text = new TextDecoder("latin1").decode(new Uint8Array(bytes));
  return text.includes(CLASSIFICATION_METADATA_KEY) || text.includes("/ObjStm");
}

/**
 * Parse the stored classification JSON (the engine response the classify policy
 * writes verbatim, minus `outcome`: `{"labels": ["Contract", "NDA"]}`) into the
 * cached stub shape, or null when absent/empty.
 */
function parseLabelsEntry(value: string): string[] | null {
  const raw = JSON.parse(value) as Record<string, unknown>;
  const labels = Array.isArray(raw.labels)
    ? raw.labels.filter(
        (label): label is string =>
          typeof label === "string" && label.trim().length > 0,
      )
    : [];
  return labels.length > 0 ? labels : null;
}

/**
 * Read the labels from a File's PDF metadata directly. Used at classify-import
 * time, when we already hold the labelled output blob, so the labels are stamped
 * onto the stub deterministically rather than via a later best-effort read.
 */
export async function readClassificationLabelsFromFile(
  file: File,
): Promise<string[] | null> {
  try {
    let bytes: ArrayBuffer | undefined;
    if (file.size <= MAX_READ_BYTES) {
      bytes = await file.arrayBuffer();
      if (!mayCarryClassification(bytes, file.size)) return null;
    }
    const result = await extractPDFMetadata(file, bytes);
    if (!result.success) return null;
    const entry = result.metadata.customMetadata.find(
      (item) => item.key === CLASSIFICATION_METADATA_KEY,
    );
    return entry ? parseLabelsEntry(entry.value) : null;
  } catch {
    return null;
  }
}

/**
 * Read the labels from a stub's file, or null when absent, unreadable, empty,
 * non-PDF, or over the size cap.
 */
export async function readStubClassificationLabels(
  stub: StirlingFileStub,
): Promise<string[] | null> {
  if (stub.type && !stub.type.toLowerCase().includes("pdf")) return null;
  if (stub.size > MAX_READ_BYTES) return null;
  const file = await fileStorage.getStirlingFile(stub.id).catch(() => null);
  if (!file) return null;
  return readClassificationLabelsFromFile(file);
}
