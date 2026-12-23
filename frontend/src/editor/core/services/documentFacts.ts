/**
 * Whether a document has form fields or embedded files, answered by PDFium in
 * the render worker. Both questions otherwise cost a main-thread copy of the
 * whole file and a pdf-lib parse; most documents have neither, and this lets
 * the viewer skip both.
 */
import { getPdfAccess } from "@editor/services/pdfAccessService";
import type { DocumentFacts } from "@editor/utils/pdfiumRenderCore";

export type { DocumentFacts };

const byBlob = new WeakMap<Blob, Promise<DocumentFacts | null>>();
/** The add path re-wraps the same bytes as fresh File objects, so identity
 *  alone would ask once per wrapper. */
const byFileKey = new Map<string, Promise<DocumentFacts | null>>();
const FILE_KEY_LIMIT = 64;
/** A failed read can succeed later (a restarted worker, a password entered
 *  since), so its answer is never reused. */
const failed = new WeakSet<Promise<DocumentFacts | null>>();

function fileKey(blob: Blob): string | null {
  if (!(blob instanceof File)) return null;
  return `${blob.name}\u0000${blob.size}\u0000${blob.type}\u0000${blob.lastModified}`;
}

/** Drops a removed file's answer, so a later file with the same metadata is read afresh. */
export function forgetDocumentFacts(blob: Blob): void {
  byBlob.delete(blob);
  const key = fileKey(blob);
  if (key) byFileKey.delete(key);
}

/** Null when the worker is unavailable or PDFium cannot open the file; callers
 *  then fall back to their own parse. */
export function getDocumentFacts(source: Blob): Promise<DocumentFacts | null> {
  const known = byBlob.get(source);
  if (known && !failed.has(known)) return known;
  const key = fileKey(source);
  const shared = key ? byFileKey.get(key) : undefined;
  if (shared && !failed.has(shared)) {
    byBlob.set(source, shared);
    return shared;
  }

  const facts: Promise<DocumentFacts | null> = loadDocumentFacts(source).catch(
    () => {
      failed.add(facts);
      return null;
    },
  );
  byBlob.set(source, facts);
  if (key) {
    byFileKey.set(key, facts);
    while (byFileKey.size > FILE_KEY_LIMIT) {
      const oldest = byFileKey.keys().next().value;
      if (oldest === undefined) break;
      byFileKey.delete(oldest);
    }
  }
  return facts;
}

/** Loaded on first question so the render worker client stays out of startup. */
async function loadDocumentFacts(source: Blob): Promise<DocumentFacts | null> {
  const { canRenderInWorker, readDocumentFactsInWorker } =
    await import("@editor/services/pdfRenderWorkerClient");
  if (!canRenderInWorker()) return null;
  return readDocumentFactsInWorker(
    source,
    getPdfAccess(source)?.password ?? "",
  );
}
