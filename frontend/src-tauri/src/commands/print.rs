use std::path::PathBuf;

use tauri::{AppHandle, Manager};

const PRINT_STAGING_DIR_PREFIX: &str = "stirling-pdf-print-";

fn sanitize_identifier(identifier: &str) -> String {
    identifier
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn print_staging_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join(format!(
        "{}{}",
        PRINT_STAGING_DIR_PREFIX,
        sanitize_identifier(&app.config().identifier)
    ));
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("Failed to create print staging directory: {error}"))?;
    Ok(dir)
}

/// Removes print files left behind by an interrupted process. Each app identifier
/// has its own directory, so another running build cannot own files here.
pub fn cleanup_stale_print_files(app: &AppHandle) {
    let Ok(dir) = print_staging_dir(app) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_type().map(|kind| kind.is_file()).unwrap_or(false) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[tauri::command]
pub fn get_print_staging_dir(app: AppHandle) -> Result<String, String> {
    print_staging_dir(&app).map(|dir| dir.to_string_lossy().into_owned())
}

#[cfg(target_os = "macos")]
mod macos {
    use std::path::Path;
    use std::sync::mpsc;

    use objc2::rc::autoreleasepool;
    use objc2::AnyThread;
    use objc2_app_kit::NSPrintInfo;
    use objc2_foundation::{MainThreadMarker, NSString, NSURL};
    use objc2_pdf_kit::{PDFDocument, PDFPrintScalingMode};
    use tauri::AppHandle;

    #[tauri::command]
    pub fn print_pdf_file_native(
        app: AppHandle,
        file_path: String,
        title: Option<String>,
    ) -> Result<(), String> {
        if !Path::new(&file_path).exists() {
            return Err(format!("Print file does not exist: {}", file_path));
        }

        let (sender, receiver) = mpsc::channel();
        app.run_on_main_thread(move || {
            let result = autoreleasepool(|_| {
                let mtm = MainThreadMarker::new()
                    .ok_or_else(|| "macOS print must run on the main thread".to_string())?;

                let path_string = NSString::from_str(&file_path);
                let file_url = NSURL::fileURLWithPath(&path_string);
                let document = unsafe { PDFDocument::initWithURL(PDFDocument::alloc(), &file_url) }
                    .ok_or_else(|| format!("Failed to load PDF for printing: {}", file_path))?;

                let print_info = NSPrintInfo::sharedPrintInfo();
                let print_operation = unsafe {
                    document.printOperationForPrintInfo_scalingMode_autoRotate(
                        Some(&print_info),
                        PDFPrintScalingMode::PageScaleDownToFit,
                        true,
                        mtm,
                    )
                }
                .ok_or_else(|| "PDFKit did not create a print operation".to_string())?;

                if let Some(job_title) = title.as_deref() {
                    print_operation.setJobTitle(Some(&NSString::from_str(job_title)));
                }

                print_operation.setShowsPrintPanel(true);
                print_operation.setShowsProgressPanel(true);
                let _ = print_operation.runOperation();
                Ok(())
            });

            let _ = sender.send(result);
        })
        .map_err(|error| error.to_string())?;

        receiver.recv().map_err(|error| error.to_string())?
    }
}

#[cfg(target_os = "macos")]
pub use macos::print_pdf_file_native;

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn print_pdf_file_native(_file_path: String, _title: Option<String>) -> Result<(), String> {
    Err("Native PDF printing is only implemented on macOS".to_string())
}
