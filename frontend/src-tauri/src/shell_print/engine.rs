//! Prints a PDF without any UI. The PDFium build bundled for the backend
//! (`runtime\jre\bin`) draws each page straight onto a GDI printer device context, so
//! text and vector art reach the printer as vectors. Paper, tray, duplex and copies
//! are the printer's defaults for the current user.

use std::ffi::{c_char, c_int, c_ulong, c_void};
use std::io::ErrorKind;
use std::path::Path;

use windows::core::{s, w, HSTRING, PCSTR, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, FreeLibrary, GetLastError, ERROR_CANCELLED, ERROR_PRINT_CANCELLED, HANDLE,
    HMODULE, WAIT_ABANDONED, WAIT_OBJECT_0,
};
use windows::Win32::Graphics::Gdi::{
    CreateDCW, DeleteDC, GetDeviceCaps, GET_DEVICE_CAPS_INDEX, HDC, HORZRES, LOGPIXELSX,
    LOGPIXELSY, VERTRES,
};
use windows::Win32::Graphics::Printing::GetDefaultPrinterW;
use windows::Win32::Storage::Xps::{AbortDoc, EndDoc, EndPage, StartDocW, StartPage, DOCINFOW};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::{
    GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
    LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
};
use windows::Win32::System::Threading::{
    CreateMutexW, ReleaseMutex, WaitForSingleObject, INFINITE,
};

use super::layout::{place, PrintableArea};

/// FPDF_RenderPage flags: annotations and, through EmbedPDF's EPDF_RENDER_WIDGETS, form
/// fields, as they appear when printed.
const RENDER_FLAGS: c_int = 0x01 | 0x800 | 0x8000;
/// FPDF_RenderPage rotation: a quarter-turn anticlockwise.
const RENDER_TURNED: c_int = 3;
const POINTS_PER_INCH: f32 = 72.0;

pub enum JobOutcome {
    Spooled { pages: u32 },
    Cancelled,
}

/// Printer drivers can show UI while a job starts (Microsoft Print to PDF's Save
/// dialog), and shell dialogs expect a single-threaded COM apartment.
pub struct ComApartment;

impl ComApartment {
    pub fn enter() -> Result<Self, String> {
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }
            .ok()
            .map_err(|error| format!("Windows could not start COM ({}).", describe(&error)))?;
        Ok(Self)
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

/// Explorer starts one process per selected file. Taking turns keeps their jobs in
/// roughly the order the files were selected and avoids rendering them all at once.
pub struct PrintTurn(HANDLE);

impl PrintTurn {
    pub fn wait() -> Option<Self> {
        let handle =
            unsafe { CreateMutexW(None, false, w!("Local\\StirlingPDF.ShellPrint")) }.ok()?;
        let waited = unsafe { WaitForSingleObject(handle, INFINITE) };
        if waited == WAIT_OBJECT_0 || waited == WAIT_ABANDONED {
            Some(Self(handle))
        } else {
            let _ = unsafe { CloseHandle(handle) };
            None
        }
    }
}

impl Drop for PrintTurn {
    fn drop(&mut self) {
        unsafe {
            let _ = ReleaseMutex(self.0);
            let _ = CloseHandle(self.0);
        }
    }
}

pub fn default_printer() -> Result<String, String> {
    let mut length = 0u32;
    let _ = unsafe { GetDefaultPrinterW(None, &mut length) };
    if length == 0 {
        return Err("No default printer is set in Windows.".to_string());
    }
    let mut buffer = vec![0u16; length as usize];
    if !unsafe { GetDefaultPrinterW(Some(PWSTR(buffer.as_mut_ptr())), &mut length) }.as_bool() {
        return Err("Windows did not report a default printer.".to_string());
    }
    let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    Ok(String::from_utf16_lossy(&buffer[..end]))
}

type DocumentHandle = *mut c_void;
type PageHandle = *mut c_void;

/// The PDFium entry points printing needs.
pub struct Pdfium {
    module: HMODULE,
    destroy_library: unsafe extern "system" fn(),
    load_document: unsafe extern "system" fn(*const c_void, usize, *const c_char) -> DocumentHandle,
    last_error: unsafe extern "system" fn() -> c_ulong,
    close_document: unsafe extern "system" fn(DocumentHandle),
    page_count: unsafe extern "system" fn(DocumentHandle) -> c_int,
    load_page: unsafe extern "system" fn(DocumentHandle, c_int) -> PageHandle,
    close_page: unsafe extern "system" fn(PageHandle),
    page_width: unsafe extern "system" fn(PageHandle) -> f32,
    page_height: unsafe extern "system" fn(PageHandle) -> f32,
    render_page: unsafe extern "system" fn(
        HDC,
        PageHandle,
        c_int,
        c_int,
        c_int,
        c_int,
        c_int,
        c_int,
    ) -> c_int,
}

impl Pdfium {
    pub fn load() -> Result<Self, String> {
        let dll = std::env::current_exe()
            .map_err(|error| format!("Stirling PDF could not find its own folder ({error})."))?
            .with_file_name("runtime")
            .join("jre")
            .join("bin")
            .join("pdfium.dll");
        let missing = || {
            format!(
                "Stirling PDF's PDF engine is missing or damaged ({}). Reinstall Stirling PDF.",
                dll.display()
            )
        };
        // pdfium.dll's own dependencies sit in the same folder.
        let module = unsafe {
            LoadLibraryExW(
                &HSTRING::from(dll.as_path()),
                None,
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
            )
        }
        .map_err(|_| missing())?;
        unsafe { Self::bind(module) }.ok_or_else(|| {
            let _ = unsafe { FreeLibrary(module) };
            missing()
        })
    }

    /// SAFETY: each signature matches its declaration in PDFium's fpdfview.h.
    unsafe fn bind(module: HMODULE) -> Option<Self> {
        unsafe {
            let init: unsafe extern "system" fn() = export(module, s!("FPDF_InitLibrary"))?;
            let pdfium = Self {
                module,
                destroy_library: export(module, s!("FPDF_DestroyLibrary"))?,
                load_document: export(module, s!("FPDF_LoadMemDocument64"))?,
                last_error: export(module, s!("FPDF_GetLastError"))?,
                close_document: export(module, s!("FPDF_CloseDocument"))?,
                page_count: export(module, s!("FPDF_GetPageCount"))?,
                load_page: export(module, s!("FPDF_LoadPage"))?,
                close_page: export(module, s!("FPDF_ClosePage"))?,
                page_width: export(module, s!("FPDF_GetPageWidthF"))?,
                page_height: export(module, s!("FPDF_GetPageHeightF"))?,
                render_page: export(module, s!("FPDF_RenderPage"))?,
            };
            init();
            Some(pdfium)
        }
    }

    pub fn print(&self, printer: &str, pdf: &Path) -> Result<JobOutcome, String> {
        let document = self.open(pdf)?;
        let pages = unsafe { (self.page_count)(document.handle) };
        if pages <= 0 {
            return Err("The PDF has no pages.".to_string());
        }
        let printer = PrinterDc::open(printer)?;

        let job_name = HSTRING::from(
            pdf.file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| "Stirling PDF".to_string()),
        );
        let job = DOCINFOW {
            cbSize: std::mem::size_of::<DOCINFOW>() as i32,
            lpszDocName: PCWSTR(job_name.as_ptr()),
            ..Default::default()
        };
        if unsafe { StartDocW(printer.dc, &job) } <= 0 {
            let error = unsafe { GetLastError() };
            // The user cancelled a file printer's Save dialog (Microsoft Print to PDF).
            if error == ERROR_CANCELLED || error == ERROR_PRINT_CANCELLED {
                return Ok(JobOutcome::Cancelled);
            }
            return Err(format!(
                "The printer \"{}\" did not accept the job ({}).",
                printer.name,
                describe(&error.to_hresult().into())
            ));
        }

        let sent = (0..pages).try_for_each(|index| self.print_page(&document, index, &printer));
        if let Err(error) = sent {
            unsafe { AbortDoc(printer.dc) };
            return Err(error);
        }
        if unsafe { EndDoc(printer.dc) } <= 0 {
            return Err(format!(
                "The printer \"{}\" did not finish the job ({}).",
                printer.name,
                describe(&unsafe { GetLastError() }.to_hresult().into())
            ));
        }
        Ok(JobOutcome::Spooled {
            pages: pages as u32,
        })
    }

    fn open(&self, pdf: &Path) -> Result<Document<'_>, String> {
        let bytes = std::fs::read(pdf).map_err(|error| match error.kind() {
            ErrorKind::NotFound => "The file was not found.".to_string(),
            _ => format!("The file could not be opened ({error})."),
        })?;
        let handle =
            unsafe { (self.load_document)(bytes.as_ptr().cast(), bytes.len(), std::ptr::null()) };
        if handle.is_null() {
            // FPDF_ERR_* codes from fpdfview.h.
            return Err(match unsafe { (self.last_error)() } {
                4 => "The PDF is password protected.",
                5 => "The PDF uses a kind of encryption Stirling PDF cannot open.",
                _ => "The file is not a PDF or is damaged.",
            }
            .to_string());
        }
        Ok(Document {
            pdfium: self,
            handle,
            _bytes: bytes,
        })
    }

    fn print_page(
        &self,
        document: &Document,
        index: c_int,
        printer: &PrinterDc,
    ) -> Result<(), String> {
        let number = index + 1;
        let page = unsafe { (self.load_page)(document.handle, index) };
        if page.is_null() {
            return Err(format!("Page {number} could not be read."));
        }
        let _close = ClosePage(self, page);
        let (width, height) = unsafe { ((self.page_width)(page), (self.page_height)(page)) };
        let placement = place(width, height, &printer.area)
            .ok_or_else(|| format!("Page {number} has no size."))?;

        if unsafe { StartPage(printer.dc) } <= 0 {
            return Err(format!("The printer stopped at page {number}."));
        }
        let (x, y) = (
            printer.dots_x(placement.left),
            printer.dots_y(placement.top),
        );
        let rendered = unsafe {
            (self.render_page)(
                printer.dc,
                page,
                x,
                y,
                printer.dots_x(placement.left + placement.width) - x,
                printer.dots_y(placement.top + placement.height) - y,
                if placement.rotated { RENDER_TURNED } else { 0 },
                RENDER_FLAGS,
            )
        };
        if rendered == 0 {
            return Err(format!("Page {number} could not be drawn."));
        }
        if unsafe { EndPage(printer.dc) } <= 0 {
            return Err(format!("The printer stopped at page {number}."));
        }
        Ok(())
    }
}

impl Drop for Pdfium {
    fn drop(&mut self) {
        unsafe {
            (self.destroy_library)();
            let _ = FreeLibrary(self.module);
        }
    }
}

struct Document<'a> {
    pdfium: &'a Pdfium,
    handle: DocumentHandle,
    /// PDFium reads from this buffer for as long as the document is open.
    _bytes: Vec<u8>,
}

impl Drop for Document<'_> {
    fn drop(&mut self) {
        unsafe { (self.pdfium.close_document)(self.handle) };
    }
}

struct ClosePage<'a>(&'a Pdfium, PageHandle);

impl Drop for ClosePage<'_> {
    fn drop(&mut self) {
        unsafe { (self.0.close_page)(self.1) };
    }
}

/// A device context for one printer, set up with the current user's defaults.
struct PrinterDc {
    name: HSTRING,
    dc: HDC,
    area: PrintableArea,
    dpi_x: f32,
    dpi_y: f32,
}

impl PrinterDc {
    fn open(printer: &str) -> Result<Self, String> {
        let name = HSTRING::from(printer);
        let dc = unsafe { CreateDCW(w!("WINSPOOL"), &name, PCWSTR::null(), None) };
        if dc.is_invalid() {
            return Err(format!("The printer \"{name}\" was not found."));
        }
        let caps = |index: GET_DEVICE_CAPS_INDEX| unsafe { GetDeviceCaps(Some(dc), index) } as f32;
        let (dpi_x, dpi_y) = (caps(LOGPIXELSX), caps(LOGPIXELSY));
        // The device context's origin is the printable area's top-left corner.
        let area = PrintableArea {
            width: caps(HORZRES) * POINTS_PER_INCH / dpi_x,
            height: caps(VERTRES) * POINTS_PER_INCH / dpi_y,
        };
        let printer = Self {
            name,
            dc,
            area,
            dpi_x,
            dpi_y,
        };
        let usable = |size: f32| size.is_finite() && size > 0.0;
        if !(usable(area.width) && usable(area.height)) {
            return Err(format!(
                "The printer \"{}\" did not report its paper size.",
                printer.name
            ));
        }
        Ok(printer)
    }

    fn dots_x(&self, points: f32) -> c_int {
        (points * self.dpi_x / POINTS_PER_INCH).round() as c_int
    }

    fn dots_y(&self, points: f32) -> c_int {
        (points * self.dpi_y / POINTS_PER_INCH).round() as c_int
    }
}

impl Drop for PrinterDc {
    fn drop(&mut self) {
        let _ = unsafe { DeleteDC(self.dc) };
    }
}

/// SAFETY: `T` must be the function pointer type of the export.
unsafe fn export<T>(module: HMODULE, name: PCSTR) -> Option<T> {
    unsafe { GetProcAddress(module, name).map(|address| std::mem::transmute_copy(&address)) }
}

fn describe(error: &windows::core::Error) -> String {
    let message = error.message();
    let message = message.trim();
    if message.is_empty() {
        format!("error {:#010X}", error.code().0)
    } else {
        message.trim_end_matches('.').to_string()
    }
}
