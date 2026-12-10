import { invoke, isTauri } from "@tauri-apps/api/core";

export interface MissingRecentFilesSetting {
  enabled: boolean;
  /** Provisioned by an administrator; Settings shows it read-only. */
  locked: boolean;
}

/** Whether recents drop files whose original was deleted, even after edits.
 *  Lives in the native store so an MDM install can set and lock it. */
export async function getMissingRecentFilesSetting(): Promise<MissingRecentFilesSetting> {
  return invoke<MissingRecentFilesSetting>("get_remove_missing_recent_files");
}

export async function setMissingRecentFilesSetting(
  enabled: boolean,
): Promise<void> {
  await invoke<void>("set_remove_missing_recent_files", { enabled });
}

/** Another window may have a file open that this one can't see. Assumes so
 *  when the count can't be read. */
export async function otherEditorWindowsOpen(): Promise<boolean> {
  try {
    return (await invoke<number>("editor_window_count")) > 1;
  } catch (error) {
    console.error("[missingRecentFilesSetting] window count failed:", error);
    return true;
  }
}

/** Reads as off when the setting can't be read: removing is the side that
 *  loses data. */
export async function shouldRemoveMissingRecentFiles(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return (await getMissingRecentFilesSetting()).enabled;
  } catch (error) {
    console.error("[missingRecentFilesSetting] read failed:", error);
    return false;
  }
}
