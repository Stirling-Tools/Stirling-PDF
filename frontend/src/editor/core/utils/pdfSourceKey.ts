import { isStirlingFile } from "@editor/types/fileContext";

const previewKeys = new WeakMap<Blob, string>();
let nextPreviewKey = 0;

/** Names a viewed PDF: its file id, or a stable key for a preview file outside the workbench. */
export function pdfSourceKey(source: File | Blob | null | undefined) {
  if (!source) return null;
  if (isStirlingFile(source)) return source.fileId;
  let key = previewKeys.get(source);
  if (!key) {
    key = `preview-${++nextPreviewKey}`;
    previewKeys.set(source, key);
  }
  return key;
}
