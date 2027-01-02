import type {
  SaveResult,
  MultiFileSaveResult,
} from "@editor-core/services/localFileSaveService";
import i18n from "i18next";
import { invoke } from "@tauri-apps/api/core";
import { beginSelfWrite, endSelfWrite } from "@editor/services/diskFileSync";
export type { SaveResult, MultiFileSaveResult };
import { assertFilesNotBlocked } from "@editor/services/policyFileGuard";
import { DesktopOs, getDesktopOs } from "@editor/services/platformService";

// The OS localises the text before the code, so only the code can be matched.
const WINDOWS_ACCESS_DENIED = /\(os error 5\)/;

async function describeSaveError(message: string): Promise<string> {
  if (!WINDOWS_ACCESS_DENIED.test(message)) return message;
  // The OS check matters: 5 is a disk I/O error on macOS and Linux.
  const os = await getDesktopOs().catch(() => DesktopOs.Unknown);
  if (os !== DesktopOs.Windows) return message;
  return i18n.t(
    "desktop.fileSave.accessDenied",
    "Windows didn't allow Stirling PDF to save here. The file may be read-only, or Controlled folder access in Windows Security may be blocking the app. Save to another folder, or allow Stirling PDF in that setting.",
  );
}

/**
 * Save file data to a local filesystem path (Tauri desktop only)
 *
 * @param data - Blob or File to save
 * @param filePath - Absolute path to save to
 * @returns Result indicating success or failure with error message
 */
export async function saveToLocalPath(
  data: Blob | File,
  filePath: string,
): Promise<SaveResult> {
  // Muted before the first byte so the watcher cannot report our own write as an
  // external change. Released by the post-save re-baseline, or by its deadline.
  beginSelfWrite(filePath);
  try {
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    const bytes = new Uint8Array(await data.arrayBuffer());
    assertFilesNotBlocked();
    // An open file is held locked (file_lock.rs), which refuses a plain write.
    // Asked first so the bytes cross IPC once; never true off Windows.
    const locked = await invoke<boolean>("holds_writable_lock", {
      path: filePath,
    });
    const wroteThroughLock =
      locked &&
      (await invoke<boolean>("write_locked_file", bytes, {
        headers: { path: encodeURIComponent(filePath) },
      }));
    if (!wroteThroughLock) await writeFile(filePath, bytes);
    return { success: true };
  } catch (error) {
    endSelfWrite(filePath);
    const message = error instanceof Error ? error.message : String(error);
    console.error("[LocalFileSave] Failed to save:", message);
    return { success: false, error: await describeSaveError(message) };
  }
}

/**
 * Show native save dialog and return selected path
 *
 * @param defaultFilename - Suggested filename
 * @param defaultDirectory - Optional default directory
 * @returns Selected file path or null if cancelled
 */
export async function showSaveDialog(
  defaultFilename: string,
  defaultDirectory?: string,
): Promise<string | null> {
  try {
    const { save } = await import("@tauri-apps/plugin-dialog");

    // Derive the file type filter from the filename extension so the dialog
    // doesn't force a .pdf extension when saving non-PDF outputs (e.g. .docx).
    const ext = defaultFilename.split(".").pop()?.toLowerCase() ?? "";
    const filters = ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [];

    const selectedPath = await save({
      defaultPath: defaultDirectory
        ? `${defaultDirectory}/${defaultFilename}`
        : defaultFilename,
      filters,
      title: i18n.t("workbenchBar.saveAs", "Save As"),
    });

    return selectedPath;
  } catch (error) {
    console.error("[SaveDialog] Failed to show dialog:", error);
    return null;
  }
}

/**
 * Prompt user to select a folder and save multiple files there
 *
 * @param files - Array of files to save
 * @param defaultDirectory - Optional default directory to open dialog in
 * @returns Result with count of files saved
 */
export async function saveMultipleFilesWithPrompt(
  files: (Blob | File)[],
  defaultDirectory?: string,
): Promise<MultiFileSaveResult> {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    const { join } = await import("@tauri-apps/api/path");

    // Prompt user to select folder
    const selectedFolder = await open({
      directory: true,
      multiple: false,
      defaultPath: defaultDirectory,
      title: i18n.t("desktop.fileSave.saveFilesTitle", "Save {{count}} files", {
        count: files.length,
      }),
    });

    // User cancelled
    if (!selectedFolder) {
      return { success: false, savedCount: 0, cancelledByUser: true };
    }

    // Save each file to the selected folder
    let savedCount = 0;
    const errors: string[] = [];

    for (const file of files) {
      try {
        const fileName =
          file instanceof File ? file.name : `output_${savedCount + 1}.pdf`;
        const filePath = await join(selectedFolder, fileName);
        const arrayBuffer = await file.arrayBuffer();
        await writeFile(filePath, new Uint8Array(arrayBuffer));
        savedCount++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${file instanceof File ? file.name : "file"}: ${message}`);
      }
    }

    if (savedCount === files.length) {
      return { success: true, savedCount };
    } else if (savedCount > 0) {
      return {
        success: false,
        savedCount,
        error: `Saved ${savedCount}/${files.length} files. Errors: ${errors.join(", ")}`,
      };
    } else {
      return {
        success: false,
        savedCount: 0,
        error: `Failed to save files: ${errors.join(", ")}`,
      };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[LocalFileSave] Failed to save multiple files:", message);
    return { success: false, savedCount: 0, error: message };
  }
}
