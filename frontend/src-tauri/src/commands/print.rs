#[cfg(target_os = "macos")]
mod macos {
    use std::io::Write;

    use objc2::rc::autoreleasepool;
    use objc2::AnyThread;
    use objc2_app_kit::NSPrintInfo;
    use objc2_foundation::{MainThreadMarker, NSString, NSURL};
    use objc2_pdf_kit::{PDFDocument, PDFPrintScalingMode};
    use tauri::AppHandle;

    /// Raw body = the PDF bytes; `title` header = the URI-encoded job title. The bytes
    /// go to a temporary file this command owns, so the page needs no temp-dir access.
    #[tauri::command]
    pub async fn print_pdf_native(
        app: AppHandle,
        request: tauri::ipc::Request<'_>,
    ) -> Result<(), String> {
        let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
            return Err("Expected raw PDF bytes".to_string());
        };
        let title = request
            .headers()
            .get("title")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| urlencoding::decode(value).ok())
            .map(|value| value.into_owned());
        let mut file = tempfile::Builder::new()
            .prefix("stirling-print-")
            .suffix(".pdf")
            .tempfile()
            .map_err(|error| error.to_string())?;
        file.write_all(bytes).map_err(|error| error.to_string())?;
        // Deleted on drop, once the print panel has closed.
        let temp_path = file.into_temp_path();
        let file_path = temp_path.to_string_lossy().into_owned();

        let (sender, receiver) = tokio::sync::oneshot::channel();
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

        let printed = receiver.await.map_err(|error| error.to_string())?;
        drop(temp_path);
        printed
    }
}

#[cfg(target_os = "macos")]
pub use macos::print_pdf_native;

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub async fn print_pdf_native(_request: tauri::ipc::Request<'_>) -> Result<(), String> {
    Err("Native PDF printing is only implemented on macOS".to_string())
}
