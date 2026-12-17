# Parser runtime benchmark

Measured on 17 Dec 2026 on one machine: Ryzen 7 7800X3D (8 cores, 16 threads), 32 GB, Windows 11. Linux figures come from Docker on the same machine. Each config ran 3 times and the median is shown. CPU and peak memory cover the whole process tree, sampled every 20 ms (`run.py`).

## What was compared

| Engine | Stack | What it does here |
|---|---|---|
| rust pdfium | Rust host + PDFium (pdfium-binaries 151.0.7891) through `libloading` | Every char with its box (the parser's raw input) |
| rust pdf_oxide 0.3.78, pdf-inspector 1.27.2, pdf-extract 0.12.1 | Pure Rust, no PDFium | Chars or text items with positions; `-md` variants give their own reading-order markdown |
| node pdf.js text | Node 22, pdfjs-dist 6.5.438, worker_threads | `getTextContent` per page |
| node fast parser | This POC's TS parser on pdf.js | Full parse: blocks, tables, headings, reading order |
| java jpdfium text | JPDFium 1.3.3 on Temurin 25 | `PdfTextExtractor.extractAll` |
| java basic / advanced converter | Stirling `PdfMarkdownConverter` / `AdvancedPdfMarkdownConverter` | Full markdown conversion (the review's "engine one") |

Ways to run PDFium in parallel:
- **1 copy, locked:** one PDFium instance, one global lock. This is what JPDFium does today.
- **N copies:** each worker thread loads its own renamed copy of the PDFium library (`pdfium_0.dll`, `pdfium_1.dll`, ...). Each copy has its own globals, so no lock is needed (`rust/src/main.rs`).
- **process pool / JVM pool:** N separate processes.

## Corpora

- **Large:** 22 real PDFs, 3,721 pages (40 to 599 pages): manuals, reports, product sheets and a Chinese government plan. They are local files, not in the repo; names are anonymised to L00 to L21.
- **Small:** 66 real-world edge-case PDFs, 131 pages, from JPDFium's test corpus (pdf.js and Mozilla bug files, IRS forms, broken files from the repair tests).
- **Columns:** 3 real pages with hand-written reading-order truth (`columns/`):
  - a 2-column paper (in the repo)
  - a 3-column web article and a 3-column German magazine page (copyrighted, so local only)
- **Real (model modes):**
  - IRS W-9, W-4 and 1040, the TraceMonkey paper (14 pages), a 23-page report and the 3 column pages
  - 2 image-only PDFs: a rasterised text page and a screenshot list

## Speed, CPU and memory (large corpus, 3,721 pages)

| Engine | Threads x processes | Pages/s | Cores busy | CPU s | Peak RAM | Errors |
|---|---|---:|---:|---:|---:|---:|
| rust pdfium, 1 copy, locked | 1 x 1 | 639 | 1.0 | 5.8 | 108 MB | 0 |
| rust pdfium, 1 copy, locked | 16 x 1 | 645 | 1.0 | 5.7 | 109 MB | 0 |
| rust pdfium, N copies | 4 x 1 | 2,442 | 3.9 | 5.9 | 196 MB | 0 |
| rust pdfium, N copies | 16 x 1 | 2,967 | 6.4 | 8.0 | 224 MB | 0 |
| **rust pdfium, N copies, 16-page jobs** | **16 x 1** | **4,034** | **12.9** | **11.9** | **201 MB** | **0** |
| rust pdfium, process pool | 1 x 16 | 2,928 | 6.1 | 7.7 | 278 MB | 0 |
| rust pdf_oxide | 1 x 1 | 1,435 | 1.0 | 2.5 | 130 MB | 0 |
| rust pdf_oxide | 16 x 1 | 5,853 | 6.7 | 4.3 | 369 MB | 0 |
| rust pdf-inspector | 16 x 1 | 1,357 | 5.5 | 15.0 | 419 MB | 0 |
| rust pdf-extract | 16 x 1 | 725 | 5.3 | 25.5 | 364 MB | 1 (panic) |
| node pdf.js text | 1 x 1 | 324 | 1.3 | 15.0 | 232 MB | 0 |
| node pdf.js text | 16 x 1 | 1,146 | 11.5 | 37.4 | 1,448 MB | 0 |
| node fast parser | 1 x 1 | 92 | 1.3 | 52.0 | 582 MB | 0 |
| node fast parser | 16 x 1 | 316 | 9.6 | 113.2 | 2,243 MB | 0 |
| java jpdfium text | 1 x 1 | 398 | 1.1 | 10.4 | 732 MB | 0 |
| java jpdfium text | 16 x 1 | 406 | 1.2 | 11.1 | 1,058 MB | 0 |
| java jpdfium text, JVM pool (cold start) | 1 x 16 | 449 | 10.7 | 88.5 | 5,873 MB | 0 |
| java basic converter | 16 x 1 | 206 | 1.6 | 28.7 | 1,534 MB | 0 |
| java advanced converter | 1 x 1 | 150 | 1.4 | 34.0 | 993 MB | 0 |
| java advanced converter | 16 x 1 | 158 | 1.7 | 40.0 | 2,382 MB | 0 |
| java advanced, JVM pool (cold start) | 1 x 16 | 230 | 11.1 | 179.7 | 7,264 MB | 0 |

- **Parallelism:**
  - Whole-document jobs stop scaling at about 8 threads, because the two 600-page files finish last.
  - 16-page jobs fix that.
  - The CPU has 8 physical cores, so per-thread speed drops past 8 threads.
- **Startup is included:** wall time counts process start (JVM start and JPDFium unpacking its native libraries).
- **JVM pools are cold start with the default heap.** Each JVM pays startup and JIT for only 1-2 files and holds about 360 MB (5.7 to 5.9 GB for 16). On the small corpus that made the JVM pool the slowest config of all (16 to 19 pages/s). A warm, tuned pool would do better; it wasn't measured.

**Warm, in one JVM** (one untimed pass first, `-Xmx4g`, `BENCH_WARMUP=1`):

| Engine | 1 thread | 16 threads |
|---|---:|---:|
| java jpdfium text | 521 pages/s | 530 pages/s |
| java advanced converter | 171 pages/s | 182 pages/s |

The advanced converter doesn't speed up with threads either, so its extra time over plain text (14.6 s of 21.7 s) sits under JPDFium's lock, not in Java code that could run in parallel. A JPDFium instance pool alone could therefore scale the existing converter.

**Where the fast parser's time goes** (Node, 1 worker, two runs each):

| Step | Wall | Pages/s |
|---|---:|---:|
| pdf.js text only | 11.3 to 11.9 s | 312 to 329 |
| + operator lists and annotations, the pdf.js calls the parser makes | 34.2 to 35.3 s | 105 to 109 |
| full fast parser | 39.3 to 39.6 s | 94 to 95 |

About 60% of the parser's time is pdf.js building operator lists (for lines, fills and ruled tables). Our layout code is about 12%.

### Small edge-case corpus (66 files, 131 pages)

- **PDFium-based engines** (Rust, Java) and **pdf.js:** 0 failures.
- **pdf_oxide:** 1 failure.
- **pdf-inspector:** 3 failures.
- **pdf-extract:** 14 failures, mostly "invalid file trailer" on files PDFium repairs.
- **False "encrypted":** pdf_oxide reported 1 file as encrypted; PDFium, pdf.js and JPDFium all open it.

## Concurrency: can PDFium run in parallel?

Yes, if each worker gets its own copy of the library. Measured:

| Check | Windows | Linux (glibc, Docker) |
|---|---|---|
| Copies are separate instances | Separate module per file name | Separate addresses per copy (`dlopen` of a different file path) |
| N copies, 16 threads, output vs single thread | 22/22 files byte-identical | 22/22 identical, 6 of 6 runs |
| N copies on the 66 edge cases | 0 errors, 3 of 3 runs | not run |
| 1 copy, 16 threads, **no lock** (control) | Segfault, 3 of 3 runs | 3 of 10 crashed (SIGSEGV or SIGTRAP); the other 7 finished but every file's text was wrong (0/22 identical) and 3-6 files failed to load |
| Speed-up, N copies vs locked, 16 threads | 6.3x with 16-page jobs | 3.5 to 3.6x (931 to 949 vs 261 to 263 pages/s, whole-file jobs, Docker on Windows) |

The control matters: without a lock, Linux fails silently, with wrong text and no crash.

## Text agreement (large corpus)

Word-level F1 against two independent references: PDFium chars and pdf.js text. Means over 22 files (`results/text_agreement.json`).

| Engine | vs PDFium | vs pdf.js | Worst file vs PDFium |
|---|---:|---:|---:|
| java jpdfium text / advanced | 0.99 / 0.98 | 0.91 / 0.90 | 0.95 |
| node pdf.js text / fast parser | 0.91 / 0.91 | 1.00 / 0.98 | 0.15 |
| rust pdf-extract | 0.88 | 0.81 | 0.00 (panic) |
| rust pdf_oxide | 0.80 | 0.77 | 0.07 |
| rust pdf-inspector | 0.73 | 0.77 | 0.00 |

These figures are after the CMap fix below.

Where PDFium and pdf.js disagree, and why:
- **A Chinese plan (CJK CID fonts):** before the fix, pdf.js in Node returned almost no text (F1 0.03), because it had no CMap files. **Fixed in the fast parser and the bench** (`packages/fast-parser/src/pdfjs.ts` now passes `cMapUrl` in Node); the browser path still needs the same.
- **A manual whose text is clipped out of view (the 0.15 worst file):** PDFium extracts the clipped text and pdf.js does not. The rendered page shows only page numbers, so pdf.js matches what a reader sees. It's a policy choice that ties into the hidden-text feature.
- **A product sheet:** PDFium order is jumbled, and pdf.js joins words without spaces.

pdf_oxide turned one file into letter soup (0.07) and lost much of two more (0.33, and U+FFFD on CJK at 0.63), so it isn't safe as the only engine.

## Reading order on 2- and 3-column pages

Scores (`columns/score.py`, `results/columns.json`):
- **order:** adjacent anchor pairs in the right order.
- **contig:** multi-line sentences that come out unbroken.

| Engine | 2-col paper order / contig | 3-col article | 3-col magazine |
|---|---|---|---|
| **api layout (heron)** | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| **api order (PP-DocLayoutV2)** | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| **java advanced converter** | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| java basic converter | 1.00 / 1.00 | 0.38 / 0.00 | 0.67 / 0.50 |
| rust pdf_oxide markdown | 1.00 / 1.00 | 0.38 / 0.25 | 1.00 / 0.75 |
| rust pdf-inspector markdown | 1.00 / 1.00 | 0.00 / 0.00 | 1.00 / 1.00 |
| raw content order (pdfium, pdf.js, jpdfium text) | 1.00 / 1.00 | 1.00 / 1.00 | 0.67 / 1.00 |
| **node fast parser (ours), after the fix** | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| api auto, after the fix | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| node fast parser, before the fix | 0.58 / 1.00 | 0.00 / 0.00 | 0.25 / 0.25 |
| api auto, before the fix | 0.58 / 1.00 | 0.38 / 0.25 | 0.42 / 0.50 |

- **Our fast parser failed on columns; now fixed.** Two bugs:
  - Its borderless-table detector read side-by-side text columns as one table. It now rejects a candidate with two or more prose columns (wide, lines nearly edge to edge, 4+ words each), or one prose column beside non-numeric ones.
  - A full-width title and image above the article blocked every page-wide gutter. It now retries gutters per vertical block when the whole page has none.
  - A 3-column regression fixture guards it. Speed is unchanged (93 pages/s, 1 worker) and the sample tables (invoices, report, mixed) are still found.
- **Raw content order scored well only because these PDFs store text in reading order.** It isn't layout analysis, and other files will differ.
- **The ONNX layout models and the Java advanced converter got all three pages right.**
- **`auto` now routes them correctly.** Before the fix, false tables sent all three pages to the table model. Now the paper and article go to layout, and the magazine page to SLANet only for its two real fact boxes.

## Model modes on real PDFs

10 real files, 61 pages, through the POC gateway, all 70 requests HTTP 200 (`real_modes.py`, `results/real_modes.json`). Median ms per page:

| fast | layout | order | tables | forms | ocr | auto |
|---:|---:|---:|---:|---:|---:|---:|
| 61 | 362 | 810 | 383 | 887 | 3,174 | 368 |

- **FFDetr (forms) against the real AcroForm widgets of IRS forms:**
  - Recall: W-9 23/23, W-4 48/48, 1040 191/199.
  - Precision: 0.98 (W-4), 0.83 (1040) and 0.46 (W-9). On the W-9 the model boxes each printed digit cell of the SSN/EIN, where the AcroForm has one widget per group, so most of the gap is granularity.
  - On non-forms it gave 2 false fields on the paper page and 13 on the 14-page paper; `auto` does not run forms there.
- **OCR (RapidOCR):** read both image-only PDFs correctly, and `auto` routed them to OCR plus layout.
- **These numbers replace the earlier synthetic-sample figures for the model tier.** The demo's precomputed results still come from the generated samples.

## What this means

**Measured:**
1. **PDFium can run in parallel inside one process.** Separate library copies, one per worker, give 6.3x the throughput of the locked design at about 200 MB (char extraction, no layout). A 16-process pool reaches about the same speed. The no-lock control proves the copies are what makes it safe. **This holds for any host language: Rust, Java or C++.**
2. **A lock can't be removed, only made per instance.** One copy without a lock crashes on Windows and corrupts text silently on Linux.
3. **Today's engines, like for like:**
   - Text extraction: PDFium from Rust 639, JPDFium warm 521, pdf.js 324 pages/s per thread.
   - Full parse: Java advanced warm 171, TS fast parser 92.
   - JPDFium's lock keeps the Java converter at that rate whatever the thread count.
4. **The fast parser's time is mostly pdf.js.** About 60% goes on operator lists and about 12% on our layout code. Rewriting the layout code alone would gain little.
5. **Pure-Rust parsers aren't ready as the only engine.** pdf_oxide is the fastest (5,853 pages/s), but it has lower text agreement, garbles some files and fails on edge cases. It could be a quick pre-check, with PDFium as the source of truth.
6. **On quality, the Java advanced converter, the ONNX layout models and (after this fix) our TS fast parser all read these columns.** Three pages is a small test.

**Open (not measured):** which host runs the instance pool.
- **(a) JPDFium pool:** an instance pool in JPDFium, plus the existing Java advanced converter emitting the spec. No port is needed. The warm run suggests its time is under the lock, so a pool should scale it; not yet shown.
- **(b) Rust core:** a Rust core with the pool, plus a port of the converter's rules, with bindings for Java, Node and Python. It's lighter on memory, but it's a port.
- **To decide:** prototype the JPDFium pool and run the advanced converter on it, then compare pages/s and memory with the Rust pool.

## JPDFium: adding real concurrency

Removing `NativeGuard` alone breaks things (see the control). A design that works, following what was measured:

1. **Instance pool:** load N copies of the native library, each a self-contained file with PDFium linked in statically, and each with its own lock. Today's Windows build splits PDFium over many DLLs. A second `jpdfium.dll` copy would bind to the `pdfium.dll` already loaded, so the copies have to carry PDFium inside.
2. **Pin each document to an instance:** a `PdfDocument` and its pages are only valid on the copy that opened it.
3. **Parsing only:** a read-only parse path (open, text, render) is the easy first target. Editing and saving can stay on one locked instance.
4. **Cost per copy:** each copy adds its own font caches. In the Rust test, 16 copies peaked at about 200 MB in total.
5. **Linux:** copies load separately by file path. glibc's `dlmopen` is an alternative but limited to about 16 namespaces.

Not measured: the JPDFium implementation itself, and macOS.

## Reproduce

```sh
cd bench/rust && cargo build --release
# Windows: pdfium.dll from pip's pypdfium2_raw; Linux/macOS: libpdfium.so / libpdfium.dylib
DOCBENCH_RUST=... DOCBENCH_PDFIUM=... DOCBENCH_JAVA=... DOCBENCH_JAVA_ARGS=<argfile with -cp> \
  python run.py <corpus_dir> results.json outputs 3
python columns/score.py <outputs_root>
python real_modes.py <pdf_dir> <out_dir>      # needs the POC stack on :8600
docker run --rm -v "$PWD/rust:/src" -v "<corpus>:/corpus:ro" -v "$PWD/linux_check.sh:/c.sh:ro" rust:1-bookworm sh /c.sh
```

The Java classpath is the `:proprietary` runtime classpath. `Bench.java` takes it from an argfile, because the classpath is longer than the Windows command-line limit.
