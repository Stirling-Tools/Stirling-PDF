import { hasAcroForm } from "@editor/utils/asciiBytes";
import { runPdfiumScan } from "@editor/services/pdfiumScanQueue";
import { readRawFormType } from "@editor/services/pdfiumService";
import { LARGE_PDF_PARSE_LIMIT } from "@editor/utils/thumbnailUtils";
import { getDocumentFacts } from "@editor/services/documentFacts";
import { getDocumentBytes } from "@editor/services/documentBytesCache";

/**
 * Whether `source` can have form fields, decided by PDFium's catalog read where
 * the render worker is available: a document without a form then costs neither
 * a main-thread copy of its bytes nor a parse. Reads the bytes and falls back
 * to {@link documentHasFormFields} otherwise.
 */
export async function sourceHasFormFields(source: Blob): Promise<boolean> {
  const facts = await getDocumentFacts(source);
  if (facts) return facts.formType !== 0;
  return documentHasFormFields(await getDocumentBytes(source), source.size);
}

/** Every overlay that asks about the same document shares one parse: callers
 *  get their bytes from the shared document cache, so the buffer identifies it. */
const probes = new WeakMap<ArrayBuffer, Promise<boolean>>();

/**
 * True when the document may contain interactive form fields.
 *
 * The literal byte scan is a hint, not proof: /AcroForm can live inside a
 * compressed object stream, which the raw bytes never spell out. pdf-lib parses
 * the xref and catalog (object streams included) without copying the file into
 * wasm, and measured flat memory at 6 ms on a 155 MB file, so it confirms every
 * size. pdf-lib rejects some shapes PDFium opens, so those fall back to PDFium's
 * catalog probe when the file is small enough to open on the main thread. A file
 * neither can parse has no form UI to show either way.
 */
export function documentHasFormFields(
  bytes: ArrayBuffer,
  byteLength: number = bytes.byteLength,
): Promise<boolean> {
  let probe = probes.get(bytes);
  if (!probe) {
    probe = probeFormFields(bytes, byteLength).then((answer) => {
      // A PDFium failure can be transient, so only a definite answer is shared.
      if (answer !== null) return answer;
      probes.delete(bytes);
      return false;
    });
    probes.set(bytes, probe);
  }
  return probe;
}

/** Null when PDFium failed to read the catalog. */
async function probeFormFields(
  bytes: ArrayBuffer,
  byteLength: number,
): Promise<boolean | null> {
  if (hasAcroForm(new Uint8Array(bytes))) return true;
  try {
    const { PDFDocument, PDFName } = await import("@cantoo/pdf-lib");
    const doc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    return doc.catalog.get(PDFName.of("AcroForm")) !== undefined;
  } catch {
    if (byteLength >= LARGE_PDF_PARSE_LIMIT) return false;
    try {
      const formType = await runPdfiumScan(() => readRawFormType(bytes));
      return formType === null ? true : formType !== 0;
    } catch {
      return null;
    }
  }
}
