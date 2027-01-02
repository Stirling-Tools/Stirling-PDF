//! Stirling-PDF Windows Thumbnail Handler
//!
//! A lightweight COM DLL that implements IThumbnailProvider for PDF files.
//! Uses the built-in Windows.Data.Pdf WinRT API to render page 1 as a thumbnail.
//! Also hosts the Explorer preview pane handler (see `preview`).

mod preview;
mod render_worker;

use std::cell::RefCell;
use std::ffi::c_void;
use std::panic::catch_unwind;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Once;
use std::time::Duration;

use windows::core::{implement, IUnknown, Interface, GUID, HRESULT, PCWSTR};
use windows::Win32::Foundation::{
    BOOL, CLASS_E_CLASSNOTAVAILABLE, CLASS_E_NOAGGREGATION, E_FAIL, E_UNEXPECTED, HMODULE, S_FALSE,
    S_OK,
};
use windows::Win32::Graphics::Gdi::{
    CreateDIBSection, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppBGRA, IWICImagingFactory,
    WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, IClassFactory, IClassFactory_Impl, IStream,
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, STATFLAG_DEFAULT, STREAM_SEEK_SET,
};
use windows::Win32::System::LibraryLoader::{
    GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, GET_MODULE_HANDLE_EX_FLAG_PIN,
};
use windows::Win32::System::Threading::{GetCurrentProcess, TerminateProcess};
use windows::Win32::UI::Shell::PropertiesSystem::{
    IInitializeWithStream, IInitializeWithStream_Impl,
};
use windows::Win32::UI::Shell::{
    IThumbnailProvider, IThumbnailProvider_Impl, SHCreateMemStream, WTS_ALPHATYPE,
};

// WinRT imports for PDF rendering
use windows::Data::Pdf::{PdfDocument, PdfPage, PdfPageRenderOptions};
use windows::Storage::Streams::{DataWriter, IRandomAccessStream, InMemoryRandomAccessStream};

// CLSID for this thumbnail handler -- must match WiX registry entries
const CLSID_STIRLING_THUMBNAIL: GUID = GUID::from_u128(0x2d2fbe3a_9a88_4308_a52e_7ef63ca7cf48);

pub(crate) static DLL_REF_COUNT: AtomicU32 = AtomicU32::new(0);

// Maximum PDF size we'll attempt to thumbnail (256 MB)
const MAX_PDF_SIZE: usize = 256 * 1024 * 1024;

// Fail the thumbnail after the deadline; end the host if the renderer is still looping after the grace
const RENDER_DEADLINE: Duration = Duration::from_secs(10);
const STUCK_GRACE: Duration = Duration::from_secs(30);
const E_TIMEOUT: HRESULT = HRESULT(0x800705B4_u32 as i32);

// ---------------------------------------------------------------------------
// ThumbnailProvider -- the COM object
// ---------------------------------------------------------------------------

#[implement(IThumbnailProvider, IInitializeWithStream)]
struct ThumbnailProvider {
    stream: RefCell<Option<IStream>>,
}

impl ThumbnailProvider {
    fn new() -> Self {
        DLL_REF_COUNT.fetch_add(1, Ordering::SeqCst);
        Self {
            stream: RefCell::new(None),
        }
    }
}

impl Drop for ThumbnailProvider {
    fn drop(&mut self) {
        DLL_REF_COUNT.fetch_sub(1, Ordering::SeqCst);
    }
}

impl IInitializeWithStream_Impl for ThumbnailProvider_Impl {
    fn Initialize(&self, pstream: Option<&IStream>, _grfmode: u32) -> windows::core::Result<()> {
        let result = catch_unwind(std::panic::AssertUnwindSafe(|| {
            *self.stream.borrow_mut() = pstream.cloned();
        }));
        match result {
            Ok(()) => Ok(()),
            Err(_) => Err(E_UNEXPECTED.into()),
        }
    }
}

impl IThumbnailProvider_Impl for ThumbnailProvider_Impl {
    fn GetThumbnail(
        &self,
        cx: u32,
        phbmp: *mut HBITMAP,
        pdwalpha: *mut WTS_ALPHATYPE,
    ) -> windows::core::Result<()> {
        let result = catch_unwind(std::panic::AssertUnwindSafe(|| {
            self.get_thumbnail_inner(cx, phbmp, pdwalpha)
        }));

        match result {
            Ok(inner) => inner,
            Err(_) => Err(E_UNEXPECTED.into()),
        }
    }
}

impl ThumbnailProvider_Impl {
    fn get_thumbnail_inner(
        &self,
        cx: u32,
        phbmp: *mut HBITMAP,
        pdwalpha: *mut WTS_ALPHATYPE,
    ) -> windows::core::Result<()> {
        let stream = self.stream.borrow();
        let stream = stream.as_ref().ok_or(E_FAIL)?;

        // Step 1: Read the IStream into a byte buffer
        let bytes = read_istream_to_vec(stream)?;
        if bytes.is_empty() {
            return Err(E_FAIL.into());
        }

        // Step 2: Render off-thread so a PDF that hangs Windows.Data.Pdf can't block Explorer
        let rendered = run_with_deadline(
            move || render_pdf_to_bgra(&bytes, cx),
            RENDER_DEADLINE,
            STUCK_GRACE,
            terminate_if_surrogate_host,
        )?;
        let hbitmap = bgra_to_hbitmap(&rendered)?;

        // Step 3: Return the HBITMAP
        unsafe {
            *phbmp = hbitmap;
            // WTSAT_ARGB = 2
            *pdwalpha = WTS_ALPHATYPE(2);
        }

        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Helper: render a PDF page to top-down BGRA pixels of the given size,
// then turn it clockwise by `turns` quarter turns (view-only rotation)
// ---------------------------------------------------------------------------

pub(crate) fn render_page(
    page: &PdfPage,
    width: u32,
    height: u32,
    turns: u8,
) -> windows::core::Result<RenderedPage> {
    let output_stream = InMemoryRandomAccessStream::new()?;
    let render_options = PdfPageRenderOptions::new()?;
    render_options.SetDestinationWidth(width)?;
    render_options.SetDestinationHeight(height)?;
    page.RenderWithOptionsToStreamAsync(&output_stream, &render_options)?
        .get()?;
    let pixels = png_stream_to_bgra(&output_stream, width, height)?;
    let (pixels, width, height) = rotate_bgra(pixels, width, height, turns);
    Ok(RenderedPage {
        pixels,
        width,
        height,
    })
}

// ---------------------------------------------------------------------------
// Helper: read IStream to Vec<u8> (with loop for short reads)
// ---------------------------------------------------------------------------

pub(crate) fn read_istream_to_vec(stream: &IStream) -> windows::core::Result<Vec<u8>> {
    unsafe {
        // Get stream size
        let mut stat = std::mem::zeroed();
        stream.Stat(&mut stat, STATFLAG_DEFAULT)?;
        let size = stat.cbSize as usize;

        if size == 0 {
            return Ok(Vec::new());
        }
        if size > MAX_PDF_SIZE {
            return Err(E_FAIL.into());
        }

        // Seek to beginning
        stream.Seek(0, STREAM_SEEK_SET, None)?;

        // Read all bytes, looping for short reads
        let mut buffer = vec![0u8; size];
        let mut total_read = 0usize;
        while total_read < size {
            let mut bytes_read = 0u32;
            stream
                .Read(
                    buffer[total_read..].as_mut_ptr() as *mut c_void,
                    (size - total_read) as u32,
                    Some(&mut bytes_read),
                )
                .ok()?;
            if bytes_read == 0 {
                break;
            }
            total_read += bytes_read as usize;
        }
        buffer.truncate(total_read);

        Ok(buffer)
    }
}

// ---------------------------------------------------------------------------
// Helper: bytes -> WinRT IRandomAccessStream
// ---------------------------------------------------------------------------

pub(crate) fn bytes_to_random_access_stream(
    bytes: &[u8],
) -> windows::core::Result<IRandomAccessStream> {
    let mem_stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&mem_stream)?;
    writer.WriteBytes(bytes)?;
    writer.StoreAsync()?.get()?;
    // Detach the writer so it doesn't close the stream
    writer.DetachStream()?;

    // Seek back to beginning
    mem_stream.Seek(0)?;

    mem_stream.cast()
}

/// Detached threads may still run DLL code after we return, so never let the host unload it.
fn pin_module() {
    static PIN: Once = Once::new();
    PIN.call_once(|| unsafe {
        let mut module = HMODULE::default();
        let _ = GetModuleHandleExW(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
            PCWSTR(pin_module as *const u16),
            &mut module,
        );
    });
}

/// Runs `work` on a thread; times out after `deadline`, calls `on_stuck` if still running `grace` later.
fn run_with_deadline<T: Send + 'static>(
    work: impl FnOnce() -> windows::core::Result<T> + Send + 'static,
    deadline: Duration,
    grace: Duration,
    on_stuck: impl FnOnce() + Send + 'static,
) -> windows::core::Result<T> {
    pin_module();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let result = catch_unwind(std::panic::AssertUnwindSafe(work))
            .unwrap_or_else(|_| Err(E_UNEXPECTED.into()));
        let _ = tx.send(result);
    });

    match rx.recv_timeout(deadline) {
        Ok(result) => result,
        Err(RecvTimeoutError::Timeout) => {
            std::thread::spawn(move || {
                if let Err(RecvTimeoutError::Timeout) = rx.recv_timeout(grace) {
                    on_stuck();
                }
            });
            Err(E_TIMEOUT.into())
        }
        Err(RecvTimeoutError::Disconnected) => Err(E_UNEXPECTED.into()),
    }
}

/// A spinning renderer thread can't be killed, so end the out-of-process host; never Explorer itself.
fn terminate_if_surrogate_host() {
    let exe = std::env::current_exe().unwrap_or_default();
    if exe
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("dllhost.exe"))
    {
        unsafe {
            let _ = TerminateProcess(GetCurrentProcess(), E_TIMEOUT.0 as u32);
        }
    }
}

pub(crate) struct RenderedPage {
    pixels: Vec<u8>,
    width: u32,
    height: u32,
}

fn render_pdf_to_bgra(bytes: &[u8], cx: u32) -> windows::core::Result<RenderedPage> {
    let init = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let result = render_pdf_to_bgra_inner(bytes, cx);
    if init.is_ok() {
        unsafe { CoUninitialize() };
    }
    result
}

fn render_pdf_to_bgra_inner(bytes: &[u8], cx: u32) -> windows::core::Result<RenderedPage> {
    // Load the PDF via WinRT
    let winrt_stream = bytes_to_random_access_stream(bytes)?;
    let pdf_doc = PdfDocument::LoadFromStreamAsync(&winrt_stream)?.get()?;

    if pdf_doc.PageCount()? == 0 {
        return Err(E_FAIL.into());
    }

    let page = pdf_doc.GetPage(0)?;

    // Render page 1 at the requested size, preserving aspect ratio
    let page_size = page.Size()?;
    let scale = cx as f64 / f64::max(page_size.Width as f64, page_size.Height as f64);
    let render_w = (page_size.Width as f64 * scale).max(1.0) as u32;
    let render_h = (page_size.Height as f64 * scale).max(1.0) as u32;
    render_page(&page, render_w, render_h, 0)
}

// ---------------------------------------------------------------------------
// Helper: PNG stream -> BGRA32 pixels via WIC
// ---------------------------------------------------------------------------

fn png_stream_to_bgra(
    winrt_stream: &InMemoryRandomAccessStream,
    width: u32,
    height: u32,
) -> windows::core::Result<Vec<u8>> {
    unsafe {
        // Seek to beginning and read PNG data
        winrt_stream.Seek(0)?;

        let size = winrt_stream.Size()? as usize;
        if size == 0 {
            return Err(E_FAIL.into());
        }

        let reader = windows::Storage::Streams::DataReader::CreateDataReader(
            &winrt_stream.GetInputStreamAt(0)?,
        )?;
        reader.LoadAsync(size as u32)?.get()?;
        let mut png_bytes = vec![0u8; size];
        reader.ReadBytes(&mut png_bytes)?;

        // Create a COM IStream from the PNG bytes
        let png_stream = SHCreateMemStream(Some(&png_bytes)).ok_or(E_FAIL)?;

        // Create WIC factory and decode the PNG
        let wic_factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;

        let decoder = wic_factory.CreateDecoderFromStream(
            &png_stream,
            std::ptr::null(),
            WICDecodeMetadataCacheOnDemand,
        )?;

        let frame = decoder.GetFrame(0)?;

        // Convert to BGRA32 to ensure consistent pixel format
        let converter = wic_factory.CreateFormatConverter()?;
        converter.Initialize(
            &frame,
            &GUID_WICPixelFormat32bppBGRA,
            WICBitmapDitherTypeNone,
            None,
            0.0,
            WICBitmapPaletteTypeCustom,
        )?;

        // Read pixels as BGRA
        let stride = width * 4;
        let buf_size = (stride * height) as usize;
        let mut pixels = vec![0u8; buf_size];
        converter.CopyPixels(std::ptr::null(), stride, &mut pixels)?;
        Ok(pixels)
    }
}

// ---------------------------------------------------------------------------
// Helper: BGRA32 pixels -> HBITMAP (DIB section)
// ---------------------------------------------------------------------------

pub(crate) fn bgra_to_hbitmap(page: &RenderedPage) -> windows::core::Result<HBITMAP> {
    let (width, height) = (page.width, page.height);
    let buf_size = (width * 4 * height) as usize;
    if page.pixels.len() != buf_size {
        return Err(E_FAIL.into());
    }
    unsafe {
        // Create a DIB section HBITMAP
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                biHeight: -(height as i32), // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [std::mem::zeroed()],
        };

        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbitmap = CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0)?;

        if bits.is_null() {
            return Err(E_FAIL.into());
        }

        // Copy pixel data into the DIB section
        std::ptr::copy_nonoverlapping(page.pixels.as_ptr(), bits as *mut u8, buf_size);

        Ok(hbitmap)
    }
}

// ---------------------------------------------------------------------------
// Helper: rotate a BGRA buffer clockwise by quarter turns
// ---------------------------------------------------------------------------

fn rotate_bgra(pixels: Vec<u8>, width: u32, height: u32, turns: u8) -> (Vec<u8>, u32, u32) {
    let turns = turns % 4;
    if turns == 0 {
        return (pixels, width, height);
    }
    let (w, h) = (width as usize, height as usize);
    let (out_w, out_h) = if turns == 2 { (w, h) } else { (h, w) };
    let mut out = vec![0u8; pixels.len()];
    for y in 0..h {
        for x in 0..w {
            let (dx, dy) = match turns {
                1 => (h - 1 - y, x),
                2 => (w - 1 - x, h - 1 - y),
                _ => (y, w - 1 - x),
            };
            let src = (y * w + x) * 4;
            let dst = (dy * out_w + dx) * 4;
            out[dst..dst + 4].copy_from_slice(&pixels[src..src + 4]);
        }
    }
    (out, out_w as u32, out_h as u32)
}

// ---------------------------------------------------------------------------
// ClassFactory
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
enum HandlerKind {
    Thumbnail,
    Preview,
}

#[implement(IClassFactory)]
struct HandlerFactory {
    kind: HandlerKind,
}

impl IClassFactory_Impl for HandlerFactory_Impl {
    fn CreateInstance(
        &self,
        punkouter: Option<&IUnknown>,
        riid: *const GUID,
        ppvobject: *mut *mut c_void,
    ) -> windows::core::Result<()> {
        unsafe {
            *ppvobject = std::ptr::null_mut();
        }

        if punkouter.is_some() {
            return Err(CLASS_E_NOAGGREGATION.into());
        }

        let unknown: IUnknown = match self.kind {
            HandlerKind::Thumbnail => ThumbnailProvider::new().into(),
            HandlerKind::Preview => preview::PreviewHandler::new().into(),
        };

        unsafe { unknown.query(&*riid, ppvobject).ok() }
    }

    fn LockServer(&self, flock: BOOL) -> windows::core::Result<()> {
        if flock.as_bool() {
            DLL_REF_COUNT.fetch_add(1, Ordering::SeqCst);
        } else {
            DLL_REF_COUNT.fetch_sub(1, Ordering::SeqCst);
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// DLL exports
// ---------------------------------------------------------------------------

#[no_mangle]
unsafe extern "system" fn DllGetClassObject(
    rclsid: *const GUID,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() {
        return E_FAIL;
    }
    *ppv = std::ptr::null_mut();

    let kind = if *rclsid == CLSID_STIRLING_THUMBNAIL {
        HandlerKind::Thumbnail
    } else if *rclsid == preview::CLSID_STIRLING_PREVIEW {
        HandlerKind::Preview
    } else {
        return CLASS_E_CLASSNOTAVAILABLE;
    };

    let unknown: IUnknown = HandlerFactory { kind }.into();

    match unknown.query(&*riid, ppv).ok() {
        Ok(()) => S_OK,
        Err(e) => e.into(),
    }
}

#[no_mangle]
extern "system" fn DllCanUnloadNow() -> HRESULT {
    if DLL_REF_COUNT.load(Ordering::SeqCst) == 0 {
        S_OK
    } else {
        S_FALSE
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hung_work_times_out_then_triggers_stuck_hook() {
        let (stuck_tx, stuck_rx) = mpsc::channel();
        let result = run_with_deadline(
            || -> windows::core::Result<()> {
                loop {
                    std::thread::park()
                }
            },
            Duration::from_millis(100),
            Duration::from_millis(100),
            move || stuck_tx.send(()).unwrap(),
        );
        assert_eq!(result.unwrap_err().code(), E_TIMEOUT);
        assert!(stuck_rx.recv_timeout(Duration::from_secs(10)).is_ok());
    }

    #[test]
    fn renders_real_pdf() {
        let bytes =
            include_bytes!("../../../src/editor/core/tests/test-fixtures/cropbox-control.pdf");
        let page = run_with_deadline(
            || render_pdf_to_bgra(bytes, 128),
            RENDER_DEADLINE,
            STUCK_GRACE,
            || {},
        )
        .unwrap();
        assert_eq!(page.width.max(page.height), 128);
        assert!(page.pixels.iter().any(|&b| b != 0));
    }
}
