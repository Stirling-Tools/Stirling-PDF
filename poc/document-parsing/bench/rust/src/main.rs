// docbench: positioned-text extraction across PDF engines, N threads, one work unit per file.
// Usage: docbench <engine> <threads> <outdir|-> <pdfium.dll> <file>...
use std::ffi::{c_char, c_int, c_void, CString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

type Doc = *mut c_void;

struct Pdfium {
    _lib: libloading::Library,
    load_doc: unsafe extern "C" fn(*const c_char, *const c_char) -> Doc,
    close_doc: unsafe extern "C" fn(Doc),
    page_count: unsafe extern "C" fn(Doc) -> c_int,
    load_page: unsafe extern "C" fn(Doc, c_int) -> *mut c_void,
    close_page: unsafe extern "C" fn(*mut c_void),
    text_load: unsafe extern "C" fn(*mut c_void) -> *mut c_void,
    text_close: unsafe extern "C" fn(*mut c_void),
    count_chars: unsafe extern "C" fn(*mut c_void) -> c_int,
    get_unicode: unsafe extern "C" fn(*mut c_void, c_int) -> u32,
    char_box: unsafe extern "C" fn(*mut c_void, c_int, *mut f64, *mut f64, *mut f64, *mut f64) -> c_int,
}
unsafe impl Send for Pdfium {}
unsafe impl Sync for Pdfium {}

impl Pdfium {
    fn load(path: &Path) -> Pdfium {
        unsafe {
            let lib = libloading::Library::new(path).expect("load pdfium");
            macro_rules! f {
                ($n:literal) => {
                    *lib.get(concat!($n, "\0").as_bytes()).expect($n)
                };
            }
            let init: unsafe extern "C" fn() = f!("FPDF_InitLibrary");
            init();
            Pdfium {
                load_doc: f!("FPDF_LoadDocument"),
                close_doc: f!("FPDF_CloseDocument"),
                page_count: f!("FPDF_GetPageCount"),
                load_page: f!("FPDF_LoadPage"),
                close_page: f!("FPDF_ClosePage"),
                text_load: f!("FPDFText_LoadPage"),
                text_close: f!("FPDFText_ClosePage"),
                count_chars: f!("FPDFText_CountChars"),
                get_unicode: f!("FPDFText_GetUnicode"),
                char_box: f!("FPDFText_GetCharBox"),
                _lib: lib,
            }
        }
    }

    // One page under the caller's lock (if any); returns chars plus a box checksum.
    fn page(&self, doc: Doc, i: c_int, out: &mut String) -> f64 {
        unsafe {
            let p = (self.load_page)(doc, i);
            if p.is_null() {
                return 0.0;
            }
            let tp = (self.text_load)(p);
            let mut sum = 0.0;
            if !tp.is_null() {
                let n = (self.count_chars)(tp);
                for c in 0..n {
                    let u = (self.get_unicode)(tp, c);
                    out.push(char::from_u32(u).unwrap_or('\u{fffd}'));
                    let (mut l, mut r, mut b, mut t) = (0.0, 0.0, 0.0, 0.0);
                    (self.char_box)(tp, c, &mut l, &mut r, &mut b, &mut t);
                    sum += l + t;
                }
                (self.text_close)(tp);
            }
            (self.close_page)(p);
            sum
        }
    }
}

struct Out {
    pages: usize,
    chars: usize,
    text: String,
}

fn pdfium_file(pd: &Pdfium, lock: Option<&Mutex<()>>, f: &Path, from: i32, to: i32) -> Result<Out, String> {
    let g = || lock.map(|m| m.lock().unwrap());
    let c = CString::new(f.to_str().unwrap()).unwrap();
    let doc = {
        let _g = g();
        unsafe { (pd.load_doc)(c.as_ptr(), std::ptr::null()) }
    };
    if doc.is_null() {
        return Err("load failed".into());
    }
    let n = {
        let _g = g();
        unsafe { (pd.page_count)(doc) }
    };
    let mut text = String::new();
    let end = if to < 0 { n } else { to.min(n) };
    for i in from..end {
        let _g = g();
        pd.page(doc, i, &mut text);
        text.push('\u{c}');
    }
    {
        let _g = g();
        unsafe { (pd.close_doc)(doc) };
    }
    Ok(Out { pages: (end - from).max(0) as usize, chars: text.chars().count(), text })
}

fn oxide_file(f: &Path) -> Result<Out, String> {
    let doc = pdf_oxide::PdfDocument::open(f).map_err(|e| e.to_string())?;
    let n = doc.page_count().map_err(|e| e.to_string())?;
    let mut text = String::new();
    let mut sum = 0.0f32;
    for i in 0..n {
        if let Ok(chars) = doc.extract_chars(i) {
            for ch in chars {
                text.push(ch.char);
                sum += ch.bbox.x + ch.bbox.y;
            }
        }
        text.push('\u{c}');
    }
    std::hint::black_box(sum);
    Ok(Out { pages: n, chars: text.chars().count(), text })
}

fn inspector_file(f: &Path) -> Result<Out, String> {
    let items = pdf_inspector::extract_text_with_positions(f).map_err(|e| e.to_string())?;
    let mut text = String::new();
    let mut pages = 0u32;
    let mut sum = 0.0f32;
    for it in &items {
        pages = pages.max(it.page);
        text.push_str(&it.text);
        text.push(' ');
        sum += it.x + it.y;
    }
    std::hint::black_box(sum);
    Ok(Out { pages: pages as usize, chars: text.chars().count(), text })
}

fn oxide_md_file(f: &Path) -> Result<Out, String> {
    let doc = pdf_oxide::PdfDocument::open(f).map_err(|e| e.to_string())?;
    let n = doc.page_count().map_err(|e| e.to_string())?;
    let text = doc.to_markdown_all(&Default::default()).map_err(|e| e.to_string())?;
    Ok(Out { pages: n, chars: text.chars().count(), text })
}

fn inspector_md_file(f: &Path) -> Result<Out, String> {
    let r = pdf_inspector::process_pdf(f).map_err(|e| e.to_string())?;
    let text = r.markdown.unwrap_or_default();
    Ok(Out { pages: r.page_count as usize, chars: text.chars().count(), text })
}

fn extract_file(f: &Path) -> Result<Out, String> {
    let pages = pdf_extract::extract_text_by_pages(f).map_err(|e| e.to_string())?;
    let text = pages.join("\u{c}");
    Ok(Out { pages: pages.len(), chars: text.chars().count(), text })
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (engine, threads, outdir, dll) = (a[1].clone(), a[2].parse::<usize>().unwrap(), a[3].clone(), PathBuf::from(&a[4]));
    let files: Arc<Vec<PathBuf>> = Arc::new(a[5..].iter().map(PathBuf::from).collect());

    let t0 = Instant::now();
    // pdfium-multi: each worker loads its own renamed copy of the DLL, so PDFium globals are per worker.
    let instances: Vec<Arc<Pdfium>> = match engine.as_str() {
        "pdfium-locked" | "pdfium-unsafe" => vec![Arc::new(Pdfium::load(&dll))],
        "pdfium-multi" => (0..threads)
            .map(|i| {
                let ext = dll.extension().map(|e| e.to_string_lossy().to_string()).unwrap_or_default();
                let copy = std::env::temp_dir().join(format!("docbench_pdfium_{i}.{ext}"));
                if !copy.exists() {
                    std::fs::copy(&dll, &copy).unwrap();
                }
                Arc::new(Pdfium::load(&copy))
            })
            .collect(),
        _ => vec![],
    };
    let init_ms = t0.elapsed().as_secs_f64() * 1e3;
    let per: i32 = std::env::var("DOCBENCH_PAGES").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let units: Arc<Vec<(PathBuf, i32, i32)>> = Arc::new(if per > 0 && !instances.is_empty() {
        let pd = &instances[0];
        files
            .iter()
            .flat_map(|f| {
                let c = CString::new(f.to_str().unwrap()).unwrap();
                let n = unsafe {
                    let d = (pd.load_doc)(c.as_ptr(), std::ptr::null());
                    let n = if d.is_null() { 0 } else { (pd.page_count)(d) };
                    if !d.is_null() { (pd.close_doc)(d) }
                    n
                };
                (0..n).step_by(per as usize).map(move |s| (f.clone(), s, s + per)).collect::<Vec<_>>()
            })
            .collect()
    } else {
        files.iter().map(|f| (f.clone(), 0, -1)).collect()
    });
    let lock = Arc::new(Mutex::new(()));
    let next = Arc::new(AtomicUsize::new(0));
    let results = Arc::new(Mutex::new(Vec::new()));

    let t1 = Instant::now();
    let hs: Vec<_> = (0..threads)
        .map(|w| {
            let (units, next, results, lock, engine, outdir) =
                (units.clone(), next.clone(), results.clone(), lock.clone(), engine.clone(), outdir.clone());
            let inst = instances.get(w).or(instances.first()).cloned();
            std::thread::spawn(move || loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                if i >= units.len() {
                    break;
                }
                let (f, from, to) = (&units[i].0, units[i].1, units[i].2);
                let s = Instant::now();
                let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match engine.as_str() {
                    "pdfium-locked" => pdfium_file(inst.as_ref().unwrap(), Some(&lock), f, from, to),
                    "pdfium-multi" | "pdfium-unsafe" => pdfium_file(inst.as_ref().unwrap(), None, f, from, to),
                    "oxide" => oxide_file(f),
                    "inspector" => inspector_file(f),
                    "extract" => extract_file(f),
                    "oxide-md" => oxide_md_file(f),
                    "inspector-md" => inspector_md_file(f),
                    e => Err(format!("unknown engine {e}")),
                }))
                .unwrap_or_else(|_| Err("panic".into()));
                let ms = s.elapsed().as_secs_f64() * 1e3;
                let name = f.file_name().unwrap().to_string_lossy().to_string();
                let name = if to < 0 { name } else { format!("{name}#{from}") };
                let row = match r {
                    Ok(o) => {
                        if outdir != "-" {
                            std::fs::write(Path::new(&outdir).join(format!("{name}.txt")), &o.text).ok();
                        }
                        serde_json::json!({"file": name, "ms": ms, "pages": o.pages, "chars": o.chars})
                    }
                    Err(e) => serde_json::json!({"file": name, "ms": ms, "error": e}),
                };
                results.lock().unwrap().push(row);
            })
        })
        .collect();
    for h in hs {
        h.join().ok();
    }
    let wall = t1.elapsed().as_secs_f64() * 1e3;
    let rows = results.lock().unwrap().clone();
    let pages: u64 = rows.iter().filter_map(|r| r["pages"].as_u64()).sum();
    println!(
        "{}",
        serde_json::json!({"engine": engine, "threads": threads, "init_ms": init_ms, "wall_ms": wall,
            "pages": pages, "pages_per_s": pages as f64 / (wall / 1e3), "files": rows})
    );
}
