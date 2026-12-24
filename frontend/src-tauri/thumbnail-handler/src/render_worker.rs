//! Background page renderer, so a slow page never blocks the preview window thread.

use std::collections::HashSet;
use std::ffi::c_void;
use std::sync::atomic::Ordering;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};

use windows::core::PCWSTR;
use windows::Data::Pdf::PdfDocument;
use windows::Win32::Foundation::{HMODULE, HWND, LPARAM, WPARAM};
use windows::Win32::Graphics::Gdi::{DeleteObject, HBITMAP};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
use windows::Win32::System::LibraryLoader::{
    FreeLibraryAndExitThread, GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_APP};

use crate::{bgra_to_hbitmap, render_page, DLL_REF_COUNT};

/// Posted to the view window when finished renders are ready to collect
pub(crate) const WM_RENDERED: u32 = WM_APP + 1;

/// One page at one size and rotation; a render is only used if it still matches
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct RenderKey {
    pub index: u32,
    pub width: i32,
    pub height: i32,
    pub turns: u8,
}

#[derive(Default)]
struct Shared {
    wanted: HashSet<RenderKey>,
    // Finished renders; a null bitmap means the page failed to render
    done: Vec<(RenderKey, isize)>,
    closed: bool,
}

pub(crate) struct RenderWorker {
    jobs: Option<Sender<RenderKey>>,
    shared: Arc<Mutex<Shared>>,
    // Keys sent or failed, so each is requested once
    requested: HashSet<RenderKey>,
}

// Windows.Data.Pdf objects are agile, so the document can be used from the worker
struct AgileDoc(PdfDocument);
unsafe impl Send for AgileDoc {}

impl RenderWorker {
    pub(crate) fn spawn(doc: PdfDocument, hwnd: HWND) -> Self {
        let shared = Arc::new(Mutex::new(Shared::default()));
        let (tx, rx) = channel::<RenderKey>();
        let worker_shared = shared.clone();
        let doc = AgileDoc(doc);
        let hwnd_raw = hwnd.0 as isize;
        DLL_REF_COUNT.fetch_add(1, Ordering::SeqCst);
        // Own a module reference so the DLL stays mapped until the thread exits
        let module_raw = add_module_ref().map(|m| m.0 as isize);
        std::thread::spawn(move || {
            run(doc, rx, worker_shared, hwnd_raw);
            DLL_REF_COUNT.fetch_sub(1, Ordering::SeqCst);
            if let Some(raw) = module_raw {
                unsafe { FreeLibraryAndExitThread(HMODULE(raw as *mut c_void), 0) };
            }
        });
        Self {
            jobs: Some(tx),
            shared,
            requested: HashSet::new(),
        }
    }

    /// Replaces the set of renders still worth doing; queued jobs outside it are skipped
    pub(crate) fn set_wanted(&mut self, wanted: HashSet<RenderKey>) {
        self.requested.retain(|key| wanted.contains(key));
        lock(&self.shared).wanted = wanted;
    }

    pub(crate) fn request(&mut self, key: RenderKey) {
        if self.requested.insert(key) {
            if let Some(jobs) = &self.jobs {
                let _ = jobs.send(key);
            }
        }
    }

    /// Finished renders; failed pages stay marked as requested so they aren't retried
    pub(crate) fn take_done(&mut self) -> Vec<(RenderKey, HBITMAP)> {
        let done = std::mem::take(&mut lock(&self.shared).done);
        done.into_iter()
            .filter(|&(_, raw)| raw != 0)
            .map(|(key, raw)| {
                self.requested.remove(&key);
                (key, HBITMAP(raw as *mut c_void))
            })
            .collect()
    }
}

impl Drop for RenderWorker {
    fn drop(&mut self) {
        // Closing the channel ends the thread after its current page
        self.jobs = None;
        let mut shared = lock(&self.shared);
        shared.closed = true;
        for (_, raw) in shared.done.drain(..) {
            delete_raw(raw);
        }
    }
}

// All locals, including the document, are dropped before COM is torn down
fn run(doc: AgileDoc, rx: Receiver<RenderKey>, shared: Arc<Mutex<Shared>>, hwnd_raw: isize) {
    let com = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    work(&doc.0, rx, &shared, hwnd_raw);
    drop(doc);
    if com.is_ok() {
        unsafe { CoUninitialize() };
    }
}

fn work(doc: &PdfDocument, rx: Receiver<RenderKey>, shared: &Mutex<Shared>, hwnd_raw: isize) {
    for key in rx {
        if !lock(shared).wanted.contains(&key) {
            continue;
        }
        let bmp = render_key(doc, key).map_or(0, |b| b.0 as isize);
        let mut guard = lock(shared);
        if guard.closed {
            delete_raw(bmp);
            return;
        }
        guard.done.push((key, bmp));
        drop(guard);
        unsafe {
            let hwnd = HWND(hwnd_raw as *mut c_void);
            let _ = PostMessageW(hwnd, WM_RENDERED, WPARAM(0), LPARAM(0));
        }
    }
}

fn add_module_ref() -> Option<HMODULE> {
    let mut module = HMODULE::default();
    unsafe {
        GetModuleHandleExW(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
            PCWSTR(add_module_ref as *const u16),
            &mut module,
        )
    }
    .ok()
    .map(|_| module)
}

fn render_key(doc: &PdfDocument, key: RenderKey) -> windows::core::Result<HBITMAP> {
    // Render unrotated, then turn the pixels so the result fills width x height
    let (w, h) = if key.turns % 2 == 1 {
        (key.height, key.width)
    } else {
        (key.width, key.height)
    };
    let page = doc.GetPage(key.index)?;
    bgra_to_hbitmap(&render_page(&page, w as u32, h as u32, key.turns)?)
}

fn delete_raw(raw: isize) {
    if raw != 0 {
        unsafe {
            let _ = DeleteObject(HBITMAP(raw as *mut c_void));
        }
    }
}

fn lock(shared: &Mutex<Shared>) -> std::sync::MutexGuard<'_, Shared> {
    shared
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}
