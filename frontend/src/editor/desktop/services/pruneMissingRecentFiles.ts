import { StirlingFileStub, FileId } from "@editor/types/fileContext";
import { fileStorage } from "@editor/services/fileStorage";
import {
  DiskUnavailableReason,
  desktopFileLinkingSupported,
  getDiskFileState,
} from "@editor/services/desktopFileLink";
import {
  GONE_RECHECK_MS,
  detachedFields,
  diskAvailabilityFields,
  isSelfWrite,
} from "@editor/services/diskFileSync";
import {
  otherEditorWindowsOpen,
  shouldRemoveMissingRecentFiles,
} from "@editor/services/missingRecentFilesSetting";
import type {
  DetachedOpenFile,
  PruneOptions,
} from "@editor-core/services/pruneMissingRecentFiles";

export type { DetachedOpenFile, PruneOptions };

/** Reconciles the file list against disk so a file deleted outside the app never shows as available;
 *  the open path re-checks for the delete-after-draw race. No-op off desktop. */

/** True for real local IndexedDB records; ephemeral `server-`/`shared-` stubs have no disk link. */
export function hasLocalRecord(stub: StirlingFileStub): boolean {
  return !stub.id.startsWith("server-") && !stub.id.startsWith("shared-");
}

/** Unedited v1 holds the same bytes as disk, so losing it loses nothing unique.
 *  Non-leaf is excluded: it is the version-history root "revert to original" needs. */
export function isPristineLocalPassthrough(stub: StirlingFileStub): boolean {
  return (
    !stub.isDirty &&
    stub.isLeaf !== false &&
    (stub.versionNumber ?? 1) === 1 &&
    (stub.toolHistory?.length ?? 0) === 0
  );
}

/** Deleting an edited record loses its only copy, so a single "gone" is not
 *  enough: the path is looked at again after the window in which a
 *  delete-then-rename save leaves it empty, and the record itself is re-read in
 *  case it was edited while the disk was being checked. */
async function stillRemovable(
  candidates: { stub: StirlingFileStub; path: string }[],
  marks: Map<FileId, DiskUnavailableReason | undefined>,
): Promise<FileId[]> {
  if (candidates.length === 0) return [];
  await new Promise((resolve) => setTimeout(resolve, GONE_RECHECK_MS));
  const checks = await Promise.all(
    candidates.map(async ({ stub, path }) => {
      if (isSelfWrite(path)) return false;
      const state = await getDiskFileState(path);
      if (state.availability === "unavailable" && marks.has(stub.id)) {
        marks.set(stub.id, state.reason);
      }
      if (state.availability !== "gone") return false;
      const current = await fileStorage.getStirlingFileStub(stub.id);
      return (
        !!current &&
        current.isLeaf !== false &&
        (current.isDirty === false || isPristineLocalPassthrough(current))
      );
    }),
  );
  return candidates.filter((_, i) => checks[i]).map(({ stub }) => stub.id);
}

/** The checks before deleting take time, and a file opened meanwhile must keep
 *  its record and the history under it. The open set is read again after the
 *  ancestor scan, with nothing awaited between that read and the caller's
 *  delete; null when files kept opening and nothing is safe to delete yet. */
async function settleDeletion(
  toDelete: FileId[],
  edited: ReadonlySet<FileId>,
  options: PruneOptions,
  openIds: ReadonlySet<FileId> | undefined,
): Promise<{ deleting: FileId[]; ancestors: FileId[] } | null> {
  const currentOpen = () =>
    options.currentOpenFileIds?.() ?? openIds ?? new Set<FileId>();
  // A window opened during the disk checks may be loading an edited file.
  const candidates =
    edited.size > 0 && (await otherEditorWindowsOpen())
      ? toDelete.filter((id) => !edited.has(id))
      : toDelete;
  let open = currentOpen();
  for (let attempt = 0; attempt < 3; attempt++) {
    const deleting = candidates.filter((id) => !open.has(id));
    if (deleting.length === 0) return null;
    // Superseded versions would otherwise linger in storage with no leaf
    // left to reach them.
    const ancestors = await fileStorage.orphanedAncestorIds(deleting, open);
    const after = currentOpen();
    if (![...deleting, ...ancestors].some((id) => after.has(id))) {
      return { deleting, ancestors };
    }
    open = after;
  }
  return null;
}

/** Local-only stubs with a dead `localFilePath`: pristine passthroughs are deleted, the rest are
 *  detached (old path kept for the UI). Server-backed skipped - the server may hold the only copy.
 *  With the remove-missing setting on, every closed record known to be saved is deleted
 *  instead, including ones detached earlier, for users whose files live on disk only briefly. */
export async function pruneMissingRecentFiles(
  stubs: StirlingFileStub[],
  options: PruneOptions = {},
): Promise<StirlingFileStub[]> {
  if (!desktopFileLinkingSupported) return stubs;

  const local = stubs.filter(
    (stub) => !stub.remoteStorageId && hasLocalRecord(stub),
  );
  const linked = local.filter((stub) => stub.localFilePath);
  const openIds = options.openFileIds;
  // Deleting needs proof the record holds nothing the disk didn't: an untouched
  // original, or a save since the last edit. No flag at all proves nothing;
  // older edits to detached files were stored that way.
  const disposable = (stub: StirlingFileStub) =>
    (stub.isDirty === false || isPristineLocalPassthrough(stub)) &&
    stub.isLeaf !== false &&
    !openIds?.has(stub.id);
  const orphaned = local.filter(
    (stub) => !stub.localFilePath && stub.orphanedFilePath && disposable(stub),
  );
  if (linked.length === 0 && orphaned.length === 0) return stubs;

  const removeMissing = await shouldRemoveMissingRecentFiles();
  if (linked.length === 0 && !removeMissing) return stubs;

  const states = await Promise.all(
    linked.map((stub) => getDiskFileState(stub.localFilePath!)),
  );

  const marks = new Map<FileId, DiskUnavailableReason | undefined>(
    linked.map((stub, i) => [
      stub.id,
      diskAvailabilityFields(states[i]).diskUnavailableReason,
    ]),
  );

  const toDelete: FileId[] = [];
  const toDetach: StirlingFileStub[] = [];
  const detachedOpen: DetachedOpenFile[] = [];
  const removable: { stub: StirlingFileStub; path: string }[] = [];
  let edited: FileId[] = [];
  linked.forEach((stub, i) => {
    if (states[i].availability !== "gone") return;
    if (openIds?.has(stub.id)) {
      toDetach.push(stub);
      detachedOpen.push({
        id: stub.id,
        name: stub.name,
        path: stub.localFilePath!,
      });
    } else if (isPristineLocalPassthrough(stub)) {
      toDelete.push(stub.id);
    } else if (removeMissing && disposable(stub)) {
      removable.push({ stub, path: stub.localFilePath! });
    } else {
      toDetach.push(stub);
    }
  });
  if (removeMissing) {
    // A DMS may have put a detached file back by checking it out again.
    const orphanStates = await Promise.all(
      orphaned.map((stub) => getDiskFileState(stub.orphanedFilePath!)),
    );
    orphaned.forEach((stub, i) => {
      if (orphanStates[i].availability === "gone") {
        removable.push({ stub, path: stub.orphanedFilePath! });
      }
    });
  }
  if (removable.length > 0 && (await otherEditorWindowsOpen())) {
    // Fall back to the setting-off outcome; a later single-window pass deletes.
    for (const { stub } of removable) {
      if (stub.localFilePath) toDetach.push(stub);
    }
  } else {
    edited = await stillRemovable(removable, marks);
    toDelete.push(...edited);
  }

  if (detachedOpen.length > 0) {
    options.onOpenFilesDetached?.(detachedOpen);
  }

  const remarked = linked.some(
    (stub) => marks.get(stub.id) !== stub.diskUnavailableReason,
  );
  if (toDelete.length === 0 && toDetach.length === 0 && !remarked) return stubs;

  let deleted: FileId[] = [];
  if (toDelete.length > 0) {
    try {
      const doomed = await settleDeletion(
        toDelete,
        new Set(edited),
        options,
        openIds,
      );
      if (doomed) {
        await fileStorage.deleteMultipleStirlingFiles([
          ...doomed.deleting,
          ...doomed.ancestors,
        ]);
        deleted = doomed.deleting;
      }
    } catch (error) {
      console.error("[pruneMissingRecentFiles] delete failed:", error);
    }
  }
  if (toDetach.length > 0) {
    await Promise.all(
      toDetach.map((stub) =>
        fileStorage
          .updateFileMetadata(stub.id, detachedFields(stub.localFilePath))
          .catch((error) =>
            console.error("[pruneMissingRecentFiles] detach failed:", error),
          ),
      ),
    );
  }

  const deleteSet = new Set<FileId>(deleted);
  const detachSet = new Map<FileId, string | undefined>(
    toDetach.map((stub) => [stub.id, stub.localFilePath]),
  );
  return stubs
    .filter((stub) => !deleteSet.has(stub.id))
    .map((stub) => {
      if (detachSet.has(stub.id)) {
        return { ...stub, ...detachedFields(detachSet.get(stub.id)) };
      }
      if (!marks.has(stub.id)) return stub;
      const mark = marks.get(stub.id);
      if (mark === stub.diskUnavailableReason) return stub;
      return { ...stub, diskUnavailableReason: mark };
    });
}
