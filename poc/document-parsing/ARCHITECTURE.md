# Document parsing: architecture and plan

The full design for Stirling-PDF document parsing, not only this demo. Written 17 Dec 2026 from the
scoping work (Linear P-ENG-40), the 15 Dec call with James, a sandboxed bake-off, the ONNX demos in
this folder, and an independent review by Fable 5.2 (`docs/fable-review.md`). Where the review
changed the plan, it says so.

## 1. What we are building

Buyers pay for two jobs our API does not do today:

- **Parser:** a PDF in, typed blocks out, in reading order, with a box on the page for each, tables as
  cells, confidence, and chunks that cite blocks. Today we return a Markdown file.
- **Extractor:** a JSON Schema in, values out, each with a confidence and a citation to the block or
  cell it came from; low scores go to the Review queue. Today nothing fills that queue.

Our edge is that we are PDF-native. Image-first parsers throw away what is inside the file; we read
it exactly: form field values, tagged structure, bookmarks, attachments (e-invoice XML), signatures,
and hidden text (white, invisible, off-page, tiny), which is a prompt-injection defence for RAG.

## 2. Principles (fixed)

1. **One spec of our own.** A versioned JSON Schema. Blocks are the truth; Markdown, HTML and chunks
   are views of them. DoclingDocument maps in and is offered as an export.
2. **We own the pipeline.** Page check, text layer, reading order, merge and assembly are ours.
3. **Rent models per stage, not pipelines.** Small models add regions and labels (layout, tables,
   OCR, form fields). Vision models plug in per page through an adapter. No third-party pipeline
   ships whole; Docling, MinerU and Marker are baselines in the corpus.
4. **Text from the text layer whenever it is healthy.** Models never re-type text the PDF already
   has. OCR only where the page check says the text layer is missing or broken.
5. **Fixed contract, pluggable everything else.** The spec, the engine contracts and the corpus
   change rarely. Engines, models, runtimes, routing rules and hardware profiles are configuration.
6. **Licence gate.** Code and weights both Apache-2.0, MIT or BSD, checked per file in CI. No AGPL,
   no revenue-capped weights (Surya, Marker), no non-commercial (MonkeyOCR v1). MinerU's code has
   extra terms (paid tier above 100M MAU or $20M monthly revenue, mandatory attribution).

## 3. The spec (v1 draft, `spec/stirling-document.schema.json`)

Have: pages (size in points, engine, textLayer, route), blocks (id, type, level, page, order, text,
box 0-1 top-left, cells with spans and header, confidence, engine, boxSource), facts, fields, run.

**Changes before it is published (from the review, adopted):**

| Change | Why |
|---|---|
| Open objects, "ignore unknown fields"; additions are minor versions | Today `additionalProperties: false` means a 1.1 document fails a 1.0 validator |
| Content-derived ids (page + quantised box + text hash) | Positional ids (`p1-b3`) change when routing or parser version changes; citations and chunks depend on them |
| `regions[] {page, box}` on a block | Paragraphs and tables that cross pages; Docling items with several boxes |
| `relations[]` (caption of, list parent, key to value) | Captions, list nesting and key-value pairs are lost today |
| Checkbox value; header kind (column, row, both) | Lost in every adapter we wrote |
| Typed `facts` and `fields` | `fields` is the Extractor product; `facts` is our moat |
| `source`: parser version, content hash, model ids; `confidenceSource` | Reproducibility, caching, and honest confidence |
| `boxSource` on cells | Vision models gave 0 of 168 cell boxes |

Later (v1.x): word spans and fonts, figure payloads (crops, chart data), per-stage confidence breakdown.

## 4. Engine contracts

The review split the single `ParseEngine` into three:

- **Stage engine:** region or page image in, boxes, labels or cells out. Layout, table structure,
  OCR, form fields. Stateless, batchable, ONNX.
- **Page engine:** a whole page in, a full page of spec blocks out. Vision models, a Docling baseline.
- **Document assembly (ours only):** document-wide passes (body font size, repeated headers and
  footers, heading tiers and paths, cross-page stitching), one reading-order pass after merge, ids,
  confidence bands, views.

Every engine declares capabilities, licence, model ids and a measured cost per hardware profile. The
router uses cost only to choose a profile's defaults offline, never at request time, so the same
PDF gives the same output on every node of a cluster.

## 5. The pipeline

```
PDF -> page check -> fast tier (rules on the text layer)
         |               |
         |               +-- healthy page: keep
         +-- scan / broken text -> OCR stage -> layout stage
         +-- table suspected    -> table stage replaces the table region only
         +-- form, no AcroForm  -> form-field stage adds fields
         +-- still low, vision on -> page engine (vision) for that page
      -> merge -> one reading-order pass -> assembly -> spec JSON -> views (Markdown, chunks)
```

**Merge rules (to design and test per rule before more models, from the review):** models
contribute regions and labels; text comes from the text layer; a model never replaces a whole page
when the fast tier is healthy (the POC's `auto` does, and loses heading levels); added form fields
and tables take their place in reading order, not appended at the end.

**Confidence:** engines report unlike things (hard-coded rule scores, detector scores, OCR
recognition scores, none at all). v1 ships coarse bands (high, medium, low) plus `confidenceSource`,
calibrated per engine on the corpus; Review thresholds on bands.

**Per-page status** (`ok`, `degraded`, `failed`), page events streamed then a final document, a cache
key of content hash + spec version + engine and model versions + options, and defined behaviour for
encrypted and damaged files.

## 6. Where it runs

| Runtime | Today | Role |
|---|---|---|
| Java + JPDFium (backend, desktop) | `AdvancedPdfMarkdownConverter` (about 25 layout classes), onnxruntime-java 1.30 with a model manager for FFDetr | See decision 1 |
| TypeScript (browser, Node) | Editor on PDFium WASM; this POC's fast parser on pdf.js | Browser parsing, the editor's read model |
| Python engine | AI engine, DocParse routes | Vision models and the Extractor (LLM) |

**Decision 1, reopened, partly measured: where the parser and the ONNX stages live.** Numbers are in `bench/RESULTS.md`.
- **History:**
  - 15-16 Dec: we decided on TypeScript in Node workers, Rust later.
  - The review then proposed the Java converter on JPDFium as engine one, on condition of JPDFium concurrency.
- **Measured on 22 real PDFs (3,721 pages):**
  - **JPDFium today:** its one global lock holds the advanced converter at 171 pages/s warm on 1 thread and 182 on 16.
  - **PDFium copies in one process:** one renamed copy of the library per worker gives 4,034 pages/s on 16 threads at 201 MB, against 645 for one locked copy (char extraction). Output was byte-identical on Windows and Linux. This works from any host language.
  - **Without a lock:** it crashes, or on Linux corrupts text silently.
  - **The TS fast parser:** 92 pages/s per thread. About 60% of that is pdf.js building operator lists and about 12% our layout code.
  - **Columns:** the Java advanced converter, the ONNX layout models and the fast parser (after a fix to its table detector) read 2- and 3-column pages correctly.
- **Settled:**
  - Run PDFium as an instance pool with page-level jobs.
  - Keep TypeScript for the browser and the editor.
  - Run ONNX stages in-process.
- **Open, and the next test:**
  - **(a)** A JPDFium instance pool with the existing advanced converter emitting the spec. No port; the warm run puts its time under the lock, so the pool should scale it.
  - **(b)** A Rust core with the pool, a port of the rules, and bindings for Java, Node and Python.
  - **To decide:** prototype (a), run the advanced converter on it, and compare pages/s and memory with the Rust pool.
- **Not measured yet:** either host's full parse on a pool, macOS, and memory with ONNX sessions per worker.
- Either way: ONNX stages leave Python, so the non-AI path never needs the AI engine.

## 7. Hardware profiles (Pi to GPU)

| Profile | Default |
|---|---|
| Raspberry Pi, small ARM | Fast tier only; SLANet and OCR stages if they measure acceptably; hard pages marked low or sent to a linked node |
| Desktop | Fast tier; stages on demand if the model download is accepted |
| CPU server | Fast tier plus all ONNX stages on flagged pages |
| GPU server | Same, plus vision page engine on low-confidence pages |
| Cluster or Cloud | Mix per tenant; each stage scales on its own |

Model sizes matter: heron 171 MB, PP-DocLayout_plus-L 130 MB, PP-DocLayoutV2 214 MB; only SLANet
(about 7 MB) and OCR (about 32 MB) are small. Default to download on demand with sha256 checks, from
one catalogue generalised from `FormDetectionModelManager`. No Pi, ARM or GPU measurement exists yet.

## 8. What we measured (directional: 14 and 6 single pages)

| Engine | Speed | Notes |
|---|---|---|
| Stirling 3.5.0 `/convert/pdf/markdown` | 0.018 s/page | No boxes; near zero on scans (NID 0.03). Run with `DISABLE_ADDITIONAL_FEATURES=true`, so it may have used the basic converter: re-run |
| Docling standard, CPU, 4 threads | 2.0 s/page mean | Boxes on every block and cell; strong on scans |
| granite-docling-258M, CPU | 29.4 s/page | Block boxes yes, cell boxes none |
| heron layout ONNX, bare onnxruntime | 0.31 to 0.44 s/page | Same boxes in Python and Node (IoU 1.0); web wasm about 4x slower |
| SLANet_plus ONNX | 25 to 45 ms/table | Clean on 2 of 4 table pages |

## 9. Projects and order

| Project | Scope | Estimate |
|---|---|---|
| A. Spec, corpus, evals | Spec v1 with the review's fixes; a real corpus (hundreds of multi-page documents, scans included); eval runner buyers can run; Pi, CPU and GPU runs | 4 weeks |
| B. Parser | Engine one emits the spec (decision 1); page check; merge and reading-order rules; OCR, table and form-field stages; `/parse` and chunks with block ids | 8 to 10 weeks TS-first; the Rust-core route is not estimated yet |
| C. Extractor | `/extract` on the spec, citations to blocks and cells, Review feed, jump to evidence | 5 weeks |
| D. PDF-native wins | Typed facts; hidden-text warnings in RAG output; parser output feeds `PdfUaTagger` for auto-tagging | Alongside B |

ENG-1164 (describe what PDF to Markdown already does) ships now. Cloud AI chunking (ENG-1163): yes,
once ids are content-derived.

## 10. Risks

A spec frozen too early; uncalibrated confidence driving Review; three server runtimes; image growth
from large layout models; a parity port that slips while competitors ship; routing that differs
between nodes; claims resting on too few pages.

## 11. This POC versus the plan

The POC proves the seams (spec, adapters, per-stage models, per-page routing, schema mapping) and is
honest about its shortcuts: pdf.js stands in for PDFium, the `auto` merge is the naive version the
review criticises, ids are positional, and the ONNX stages run in Python for speed of building.
