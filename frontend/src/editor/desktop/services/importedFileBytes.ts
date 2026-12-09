import { pendingFilePathMappings } from "@editor/services/pendingFilePathMappings";
import { readFileFromDisk } from "@editor/services/desktopFileLink";
import {
  isDroppedFile,
  markDroppedFile,
} from "@editor/services/fileImportPaths";

export { markDroppedFile };

const COPY_LIMIT_BYTES = 512 * 1024 * 1024;
// Copies stay in memory for the session, so one drop may only copy this much in total.
const COPY_BUDGET_BYTES = 1024 * 1024 * 1024;

async function copyBytes(file: File): Promise<ArrayBuffer | null> {
  const path = await pendingFilePathMappings.get(file);
  const fromDisk = path ? await readFileFromDisk(path) : null;
  if (fromDisk?.byteLength === file.size) return fromDisk;
  return file.arrayBuffer().catch(() => null);
}

async function fileWithOwnBytes(file: File): Promise<File> {
  const bytes = await copyBytes(file);
  if (!bytes) return file;
  const copy = new File([bytes], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  });
  const sourcePath = pendingFilePathMappings.get(file);
  if (sourcePath !== undefined) pendingFilePathMappings.set(copy, sourcePath);
  return copy;
}

/** Copies dropped files one at a time so a large drop never holds every copy at once. */
export async function filesWithOwnBytes(
  files: File[],
  budgetBytes = COPY_BUDGET_BYTES,
): Promise<File[]> {
  const result: File[] = [];
  let remaining = budgetBytes;
  for (const file of files) {
    const copyable =
      isDroppedFile(file) &&
      file.size <= COPY_LIMIT_BYTES &&
      file.size <= remaining;
    if (!copyable) {
      result.push(file);
      continue;
    }
    const copy = await fileWithOwnBytes(file);
    if (copy !== file) remaining -= file.size;
    result.push(copy);
  }
  return result;
}
