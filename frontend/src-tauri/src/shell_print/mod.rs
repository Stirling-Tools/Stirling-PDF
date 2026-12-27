//! `--print` and `--print-to`, the commands behind Explorer's Print menu entry and
//! drag-to-printer (the installers register them as the `print` and `printto` verbs).
//! The process prints and exits without opening a window or starting the backend.

mod engine;
mod layout;

use std::ffi::OsString;
use std::path::PathBuf;

use windows::core::{w, HSTRING};
use windows::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND};

use crate::utils::add_log;
use engine::{default_printer, ComApartment, JobOutcome, Pdfium, PrintTurn};

const USAGE: &str = "Usage:\n  Stirling-PDF.exe --print <file.pdf>...\n  Stirling-PDF.exe --print-to <printer> <file.pdf>...";

#[derive(Debug, PartialEq)]
pub struct PrintRequest {
    /// `None` prints to the Windows default printer.
    pub printer: Option<String>,
    pub files: Vec<PathBuf>,
}

/// `None` unless the first argument asks for printing; `Some(Err)` when it does but
/// the rest of the command line is incomplete.
pub fn parse(args: &[OsString]) -> Option<Result<PrintRequest, String>> {
    let mut rest = args.iter().skip(1);
    let printer = match rest.next()?.to_str()? {
        "--print" => None,
        "--print-to" => match rest.next() {
            Some(name) if !name.is_empty() => Some(name.to_string_lossy().into_owned()),
            _ => return Some(Err(USAGE.to_string())),
        },
        _ => return None,
    };
    let files: Vec<PathBuf> = rest.map(PathBuf::from).collect();
    if files.is_empty() {
        return Some(Err(USAGE.to_string()));
    }
    Some(Ok(PrintRequest { printer, files }))
}

/// Returns the process exit code: 0 when every file was sent, 1 when any failed, 2 for
/// a malformed command line.
pub fn run(request: Result<PrintRequest, String>) -> i32 {
    // The windowed app turns this on when its event loop starts, which print mode never
    // reaches; without it Windows stretches the printer's dialogs into a blurry bitmap.
    let _ = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let request = match request {
        Ok(request) => request,
        Err(usage) => {
            show_error(&usage);
            return 2;
        }
    };

    let turn = PrintTurn::wait();
    let failures = print_all(&request);
    // Let the next file's process print while this one waits on its error dialog.
    drop(turn);
    if failures.is_empty() {
        return 0;
    }
    for failure in &failures {
        add_log(format!("🖨️ Print failed: {failure}"));
    }
    show_error(&format!(
        "Stirling PDF could not print:\n\n{}",
        failures.join("\n\n")
    ));
    1
}

fn print_all(request: &PrintRequest) -> Vec<String> {
    let _com = match ComApartment::enter() {
        Ok(apartment) => apartment,
        Err(error) => return vec![error],
    };
    let printer = match request.printer.clone().map_or_else(default_printer, Ok) {
        Ok(printer) => printer,
        Err(error) => return vec![error],
    };
    let pdfium = match Pdfium::load() {
        Ok(pdfium) => pdfium,
        Err(error) => return vec![error],
    };

    let mut failures = Vec::new();
    for file in &request.files {
        let path = if file.is_absolute() {
            file.clone()
        } else {
            std::env::current_dir()
                .map(|dir| dir.join(file))
                .unwrap_or_else(|_| file.clone())
        };
        add_log(format!("🖨️ Printing {} on \"{printer}\"", path.display()));
        match pdfium.print(&printer, &path) {
            Ok(JobOutcome::Spooled { pages }) => {
                add_log(format!("🖨️ Sent {pages} page(s) of {}", path.display()));
            }
            Ok(JobOutcome::Cancelled) => {
                add_log(format!("🖨️ Printing {} was cancelled", path.display()));
            }
            Err(reason) => failures.push(format!("{}\n{reason}", path.display())),
        }
    }
    failures
}

fn show_error(message: &str) {
    unsafe {
        MessageBoxW(
            None,
            &HSTRING::from(message),
            w!("Stirling PDF"),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<OsString> {
        std::iter::once("Stirling-PDF.exe")
            .chain(list.iter().copied())
            .map(OsString::from)
            .collect()
    }

    #[test]
    fn ordinary_launches_are_not_print_requests() {
        assert_eq!(parse(&args(&[])), None);
        assert_eq!(parse(&args(&["C:\\docs\\a.pdf"])), None);
        assert_eq!(parse(&args(&["C:\\docs\\a.pdf", "--print"])), None);
    }

    #[test]
    fn print_uses_the_default_printer() {
        assert_eq!(
            parse(&args(&["--print", "C:\\docs\\a.pdf", "C:\\docs\\b.pdf"])),
            Some(Ok(PrintRequest {
                printer: None,
                files: vec!["C:\\docs\\a.pdf".into(), "C:\\docs\\b.pdf".into()],
            }))
        );
    }

    #[test]
    fn print_to_takes_the_printer_first() {
        // Explorer's printto verb: --print-to "%2" "%1".
        assert_eq!(
            parse(&args(&[
                "--print-to",
                "\\\\server\\Floor 2",
                "C:\\docs\\a.pdf"
            ])),
            Some(Ok(PrintRequest {
                printer: Some("\\\\server\\Floor 2".to_string()),
                files: vec!["C:\\docs\\a.pdf".into()],
            }))
        );
    }

    #[test]
    fn incomplete_print_commands_are_rejected() {
        assert!(matches!(parse(&args(&["--print"])), Some(Err(_))));
        assert!(matches!(parse(&args(&["--print-to"])), Some(Err(_))));
        assert!(matches!(
            parse(&args(&["--print-to", "Printer"])),
            Some(Err(_))
        ));
        assert!(matches!(
            parse(&args(&["--print-to", "", "C:\\docs\\a.pdf"])),
            Some(Err(_))
        ));
    }
}
