import { invoke } from "@tauri-apps/api/core";
import { fileStorage } from "@editor/services/fileStorage";
import { localFolderStorage } from "@editor/services/localFolderStorage";
import { localProcessingFolderStorage } from "@editor/services/localProcessingFolderStorage";

function settledValues<T>(result: PromiseSettledResult<T[]>): T[] {
  return result.status === "fulfilled" ? result.value : [];
}

function distinctPaths(paths: (string | undefined)[]): string[] {
  return [...new Set(paths.filter((path): path is string => !!path))];
}

/**
 * Hands Rust the folders and linked files recorded before file access was scoped, so
 * they keep working after the upgrade. Rust honours only the first call per install,
 * so this must run at startup, before anything else in the page can make that call.
 * A store that cannot be read is sent as empty rather than skipping the call.
 */
export async function migrateLegacyFsGrants(): Promise<void> {
  if (!(await invoke<boolean>("legacy_fs_grants_pending"))) return;
  const [mounted, processing, stubs] = await Promise.allSettled([
    localFolderStorage.getAllFolders(),
    localProcessingFolderStorage.folders(),
    fileStorage.getAllStirlingFileStubs(),
  ]);
  const folders = distinctPaths([
    ...settledValues(mounted).map((folder) => folder.directory),
    ...settledValues(processing).map((folder) => folder.directory),
  ]);
  const files = distinctPaths(
    settledValues(stubs).map((stub) => stub.localFilePath),
  );
  await invoke("migrate_legacy_fs_grants", { files, folders });
}
