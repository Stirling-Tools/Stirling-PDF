//! The webview reads and writes local files only inside the fs scope. Every grant
//! comes from something the user did outside the page (a dialog pick, an OS open, a
//! drop), never from a path the page names, so a script running in the page cannot
//! widen its own access. tauri-plugin-persisted-scope carries grants across restarts.

use crate::utils::{add_log, app_data_dir};
use std::io::ErrorKind;
use std::path::Path;
use tauri::fs::Scope;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_fs::FsExt;

const LEGACY_MIGRATION_MARKER: &str = ".fs-grants-migrated";

/// Allows the path as given and its canonical form. The scope canonicalises a path
/// that exists before matching it, but not the patterns it holds, so a path through a
/// symlink (macOS `/var`, `/tmp`) would stop matching once its files exist.
fn allow(scope: &Scope, path: &Path) -> tauri::Result<()> {
    let canonical = std::fs::canonicalize(path).ok();
    let forms = std::iter::once(path).chain(canonical.as_deref().filter(|form| *form != path));
    for form in forms {
        if form.is_dir() {
            scope.allow_directory(form, true)?;
        } else {
            scope.allow_file(form)?;
        }
    }
    Ok(())
}

/// Grants the webview a path the user handed the app outside the page: a folder with
/// everything under it, or a single file. Never call it with a path the page supplied.
pub fn grant_path<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    if let Err(error) = allow(&app.fs_scope(), path) {
        add_log(format!(
            "Could not grant file access to {}: {}",
            path.display(),
            error
        ));
    }
}

/// Whether the page may touch `path`. A command that takes a path from the page must
/// check it: the fs scope guards only the fs plugin's own commands.
pub fn is_granted<R: Runtime>(app: &AppHandle<R>, path: &Path) -> bool {
    app.fs_scope().is_allowed(path)
}

/// The onboarding demo reads Downloads without a pick. Granted here rather than in the
/// capability file so that `is_granted` sees it too.
pub fn grant_downloads<R: Runtime>(app: &AppHandle<R>) {
    if let Ok(downloads) = app.path().download_dir() {
        grant_path(app, &downloads);
    }
}

/// Keeps the app's own data out of reach even inside a folder the user granted: the
/// backend's settings and the persisted scope itself live there.
pub fn forbid_app_directories<R: Runtime>(app: &AppHandle<R>) {
    let scope = app.fs_scope();
    let paths = app.path();
    let directories = [
        Some(app_data_dir()),
        paths.app_data_dir().ok(),
        paths.app_local_data_dir().ok(),
        paths.app_config_dir().ok(),
        paths.app_cache_dir().ok(),
        paths.app_log_dir().ok(),
    ];
    for directory in directories.into_iter().flatten() {
        if let Err(error) = scope.forbid_directory(&directory, true) {
            add_log(format!(
                "Could not protect {}: {}",
                directory.display(),
                error
            ));
        }
    }
}

/// Creates the marker; false when an earlier call already did.
fn claim_once(marker: &Path) -> std::io::Result<bool> {
    if let Some(parent) = marker.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // create_new, so two windows starting together cannot both claim it.
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(marker)
    {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(false),
        Err(error) => Err(error),
    }
}

/// Grants the folders and linked files the app recorded before file access was
/// scoped. Runs once per install: the first call claims it even when empty, which the
/// app's own startup makes, and every later call is refused. Returns whether this
/// call was the one that ran.
#[tauri::command]
pub fn migrate_legacy_fs_grants(
    app: AppHandle,
    files: Vec<String>,
    folders: Vec<String>,
) -> Result<bool, String> {
    let marker = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(LEGACY_MIGRATION_MARKER);
    if !claim_once(&marker).map_err(|error| error.to_string())? {
        return Ok(false);
    }
    let scope = app.fs_scope();
    let granted_files = files
        .iter()
        .map(Path::new)
        .filter(|path| path.is_file() && allow(&scope, path).is_ok())
        .count();
    let granted_folders = folders
        .iter()
        .map(Path::new)
        .filter(|path| path.is_dir() && allow(&scope, path).is_ok())
        .count();
    add_log(format!(
        "Granted {} file(s) and {} folder(s) recorded before scoped file access",
        granted_files, granted_folders
    ));
    Ok(true)
}

/// Whether the one-time migration has yet to run, so the page reads its records only
/// when they are needed.
#[tauri::command]
pub fn legacy_fs_grants_pending(app: AppHandle) -> bool {
    app.path()
        .app_data_dir()
        .map(|dir| !dir.join(LEGACY_MIGRATION_MARKER).exists())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("stirling_{}_{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn claims_the_marker_only_once() {
        let marker = temp_dir("fs_grants_once").join("nested").join("marker");
        assert!(claim_once(&marker).unwrap());
        assert!(!claim_once(&marker).unwrap());
        assert!(!claim_once(&marker).unwrap());
    }
}
