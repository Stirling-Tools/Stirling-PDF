# Document parsing: independent architecture review

Reviewer: Fable 5.2, 17 Dec 2026. Read only; nothing was run. Measured numbers are quoted from the bake-off results and the ONNX demo results (14 and 6 single pages, so directional only). Week figures in sections 4 and 6 are my estimates.

## Verdict

The strategy is right: own the spec and the assembly, rent models per stage, ship no third-party pipeline, judge on a corpus. The seam is proven (heron ONNX on bare onnxruntime, 0.31 to 0.44 s/page, 549 MiB peak). The plan is wrong in one large way: about 7.5 weeks go on porting a parser we already have into a third runtime before a buyer sees a box.

## 1. Architecture

**Spec.** Good bones (blocks as truth, 0-1 top-left boxes, `boxSource`, cells with spans). Not ready to freeze:

- **Versioning is broken as written.** `additionalProperties: false` plus `version ^1\.[0-9]+$` means a 1.1 document fails a 1.0 validator. Pick one: open objects with "ignore unknown fields", or every addition is a major.
- **The buyer-facing parts are untyped.** `facts`, `fields`, `run` and `extra` are bare objects, yet `fields` (values, confidence, citations) is the whole Extractor product.
- **Missing for v1** (bake-off section 7): multi-region blocks (`regions[] {page, box}` for cross-page paragraphs and tables), relations (parent, caption, list nesting, key to value), checkbox value, header kind, `boxSource` on cells. `source` also needs parser version, content hash and model ids. Word spans, fonts and figure payloads can wait.
- **Ids are positional** (`p1-b3`, or `p1-layout-heron-7` when a model handles the page), so the same paragraph changes id when routing or a parser version changes. Citations and chunks depend on ids. Make them content-derived (page, quantised box, text hash).
- **Naming drifts** between scope doc (`bbox`, `/extract-fields`), deck (`/extract`) and schema (`box`). Settle before generating types.

**Engine contract.** `parse(pages): AsyncIterable<PageResult>` conflates two things. Layout, table, OCR and form models are stage engines (region in, boxes or cells out); Docling or a vision model are page engines. And `parse.ts` needs whole-document passes (body font size, repeated header bands, heading tiers, heading paths). Define three contracts: stage, page, and a document assembly step that only we own.

**Router and merge.** The core of "we own the pipeline" is the thinnest code in the POC (`engine/app/modes/auto.py`, 154 lines):

- Any page with 2 or more columns is replaced wholesale by heron blocks, throwing away the fast tier's heading levels and paths. On the bake-off multi-column pages the rule-based Java converter scored NID 0.993 against Docling's 0.986, so there is no evidence a model does better there.
- Detected form fields are appended at `order + 10000` and unmatched tables at `+ 1000`, outside reading order.
- Vision replaces the whole page; no cross-page table or paragraph stitching exists.

Write the rules down: text from the text layer whenever it is healthy; models contribute only regions and labels; one reading-order pass (ours) after merge on every page.

**Confidence.** Fast-tier confidence is hard-coded constants (0.85 ruled table, 0.6 borderless) scaled by garbled ratio. Docling and the VLM export none per block; heron gives detector scores; OCR gives recognition scores. Unlike quantities share one 0-1 field, routed on a single 0.6 threshold, that the Review hold will also threshold on. Calibrate per engine against the corpus, or ship v1 with coarse bands (high, medium, low) plus `confidenceSource`.

**Caching, streaming, failure.** None is designed. Needed: a cache key (content hash, spec version, engine and model versions, options); page events then a final assembled document; per-page status (`ok`, `degraded`, `failed`) so one bad page does not fail a 400-page job; limits; behaviour for encrypted and damaged PDFs.

## 2. Runtime: what I would pick

Facts from the code that the deck does not weigh:

- `AdvancedPdfMarkdownConverter` already runs on **JPDFium**, with about 25 layout classes (ColumnLayout, HeadingDetector, PageStitcher, TableGrid, RuledTables). The bake-off measured Stirling 3.5.0 `/convert/pdf/markdown` at 0.018 s/page warm, tied with Docling on born-digital pages (it ran with `DISABLE_ADDITIONAL_FEATURES=true`; confirm that was this converter and not the basic one). Internally lines carry x, y, width and height and tables keep rows and column bounds; paragraphs and headings are flattened to Markdown strings before output, so type and box must be threaded through, not invented.
- The backend already ships **onnxruntime-java 1.30** for FFDetr, with a model manager, catalogue, sha256 checks and a JPDFium rasteriser (`formdetection/`).
- **Desktop already bundles a JRE and the backend jars** (`tauri.conf.json`). "Desktop: no accurate tier" holds for Node and Python, not Java; ONNX is just not bundled there today (`-PbundleOnnxRuntime` is Docker only, about 42 MB). Java gives desktop the model tier offline.

**My pick: Java + JPDFium is the server and desktop home for the parser and for the ONNX stages. Python keeps only vision models and the Extractor. TypeScript becomes a second engine behind the same contract, built when the editor needs an in-browser read model, not before.**

Why:

1. Project B's exit bar is parity with the Java converter. Five weeks to reach where we are, plus 2.5 to add Node to the image, is zero buyer-visible gain. The scope doc itself rates exposing positions from the converter (ENG-1162) as small to medium.
2. "Small models run without the AI engine" needs ONNX in Java or Node, not Python, where the POC runs them. Node parity is proven (IoU 1.0 on an identical tensor); Java wins on reuse, since that stack already ships.
3. PDFium crash isolation argues for a worker process, not for Node specifically. In Java that means a second JVM, which costs more idle memory than a Node worker. I did not verify how JPDFium concurrency is handled today; the pick is conditional on that check.
4. RAG and automation buyers call a server API. No-upload browser parsing helps the editor, not this buyer.

The cost: if the editor later needs the model in the browser, we keep two rule engines until one wins on the corpus. The "pluggable engines" thesis says that should be cheap.

If TS-first stays: still move the ONNX stages out of Python, and prove the fast tier on PDFium WASM (see section 5). onnxruntime-web was about 4x slower than onnxruntime-node (about 1.4 s against 0.33 s) and the browser page was "built, not run". Rust: do not plan for it unless it replaces both.

## 3. Pi to GPU, registry, licence

- **Profiles are untested.** No ARM, Pi or GPU number exists. The 4 GB cap run is x86 under a cgroup.
- **"Small ONNX models" are not small**: heron 171 MB, PP-DocLayout_plus-L 130 MB, PP-DocLayoutV2 214 MB; only SLANet (7.8 MB) and OCR (about 32 MB) are. PP-DocLayout-S has no official ONNX. Decision 4 (models in the main image) needs a size budget; default to download on demand.
- **Registry**: one catalogue for all stages (url, sha256, licence, input spec, thresholds, calibration, cost per profile). Generalise `FormDetectionModelManager` rather than add a second `models.json`.
- **Router**: must be deterministic per config. If measured `cost()` steers it, one PDF gives different output on two nodes of a cluster, and caches and evals stop meaning anything.
- **Licence gate** is good. Make it a CI check on the catalogue (per file, not per repo: TableFormer v1 carries CDLA and Apache tags), and add third-party ONNX exports to it. "TableFormer on server" is torch only, so it cannot be a stage in the ONNX tier.

## 4. Product, sequencing, effort

Parser plus Extractor is the right scope. What is missing or misplaced:

1. **Buyer-runnable evals are deferred; they should be in v1.** The harness has to exist anyway; publishing it is the cheapest proof against Reducto and LlamaParse (gap 10).
2. **PDF-native wins are our moat and sit in an untyped `facts` bag.** Real AcroForm values, tagged structure, outlines, signatures and hidden-text warnings (prompt-injection defence for RAG) are things image-first competitors cannot do. Type them and lead with them. The deck lists the tagged-PDF tree as the default order stage, but the POC only reads a `tagged` flag.
3. **Auto-tagging is the spec in reverse.** `pdf/ua/LayoutAnalyzer` is already a second rule-based layout analyser (PDFBox); a TS port makes three. Parser output should feed `PdfUaTagger` instead.
4. **Scans.** The scope says existing OCR first, the deck says PP-OCRv5, the POC ships PP-OCRv6 small, and the demos never ran OCR. Today's converter scores NID 0.029 on scans. Buyers will send scans on day one; decide.
5. **Cloud AI chunking (ENG-1163):** yes. Chunks carry block ids, so fix ids first.
6. **Effort.** The deck's Project A grew past the scope doc (engine contract, hardware profiles, three-machine bake-off) and kept 2.5 weeks. B at 5 holds a full port, spec, router, two model stages, a public endpoint and chunking. C at 4 works only for text-anchored citations. TS-first, I would plan A 4, B 8 to 10, C 5.

## 5. Deck claims the measurements do not support

1. "Fast tier handles most pages": no routing-rate measurement exists, and the TS parser has no accuracy score at all (the bake-off scored the Java converter).
2. "PDFium WASM in browser and Node": the POC is pdf.js, whose text output differs from PDFium.
3. "One process each": the POC pool is `worker_threads`; the Python engine serialises on a lock.
4. "Page at a time, flat memory": the fast tier needs document passes.
5. "Every block has a box, every cell its own box": both are optional in the schema, the seams slide itself says the box is optional, and the VLM gave 0 of 168 cell boxes.
6. "id is stable", "extra is typed", confidence "per word": none is true in the schema.
7. Profiles slide says "Docling on hard pages, today's default", against "no third-party pipeline ships".
8. SLANet was clean on 2 of 4 table pages; multi-page input was untested everywhere.
9. Stale: the sources slide still says "nothing external was run".

## 6. The five changes I would make

1. **Make the existing Java converter engine number one: emit spec JSON with types, boxes and cells from it (my estimate 3 to 4 weeks, to confirm against the code).** Why: buyers get gaps 1, 2 and 6 weeks sooner, the spec is tested by a real engine, and it becomes the corpus oracle.
2. **Run ONNX stages in Java on the existing form-detection stack; Python only for vision and extraction.** Why: one fewer runtime on the non-AI path, and desktop gets the model tier.
3. **Fix the spec before publishing: open-object versioning, content-derived ids, `regions[]`, relations, typed `facts` and `fields`, provenance.** Why: these cannot be changed after buyers store ids.
4. **Write the merge, reading-order and confidence rules as a design, with corpus tests per rule, before adding models.** Why: it is the only part that is ours, and today it is 154 lines of page replacement.
5. **Ship the corpus and eval runner publicly with v1, on a real multi-page corpus (hundreds of pages, scans included), with Pi and GPU runs.** Why: every strong claim in the deck currently rests on 14 single pages.

## Top risks

A spec frozen too early; uncalibrated confidence driving Review; three server runtimes (Java, Node, Python); image growth from 130 to 214 MB models; a parity port that slips while competitors ship; routing that differs between nodes.
