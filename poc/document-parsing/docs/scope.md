# Document parsing: scope (RICE 2.4, P-ENG-40)

Draft, 16 Dec 2026, updated 17 Dec. The deck "Document parsing: spec, pipeline and plan" is the current version; where they differ, the deck wins.

 Inputs: Matt's gaps doc, Connor's code-read comments on ENG-1160 to ENG-1165, and the 15 Dec text editor architecture call with James.

## Decisions

1. **Runtime is Node, not Rust (for now).** The parser is a shared TypeScript package. It runs in the browser on the PDFium WASM we already ship (EmbedPDF), and on the server in pooled Node worker processes. Process isolation also covers the PDFium thread-safety and memory problem raised in the call. A Rust port stays possible later: same schema, same corpus tests, different driver.
2. **The schema is the contract, not the parser.** One versioned JSON document model that every parser (TS, Java interim, Docling, future Rust) must emit. It should be the read side of James's text editor document model, so we build one model, not two.
3. **Desktop ships no Node.** Desktop runs the parser in the webview. It loses only headless background parsing (automation without the UI open). Accepted.
4. **The Extractor stays in the Python engine.** It consumes the schema and uses block boxes for citations.

## Schema v1 (starting point: `DocBlock` on `docparse-editor-tools`)

- Document: `schemaVersion`, `pages[] {index, width, height, rotation}`, `blocks[]`, `source {parser, parserVersion}`.
- Block: `id`, `type` (title, heading, paragraph, list item, table, figure, caption, header, footer, footnote, formula), `page`, `bbox` (normalised 0 to 1), `readingOrder`, `text`, `headingPath[]`, `origin` (native or ocr), optional `confidence`.
- Table block adds `cells[] {row, col, rowSpan, colSpan, text, bbox}`.
- Markdown and chunks are **derived** from blocks, never parsed separately. Chunks carry the block ids, so every chunk maps back to a page and box.

## What happens to what we already have

| Thing | Decision |
| -- | -- |
| `AdvancedPdfMarkdownConverter` (Java, behind `/convert/pdf/markdown` and `/docparse/ingest`) | Reference implementation. Port its layout logic (ColumnLayout, HeadingDetector, PageStitcher, TableGrid) to TS. It stays live until the TS parser matches or beats it on the corpus, then both endpoints switch. No interim Java JSON output (that is ENG-1162's small/medium change, but it would be built twice). |
| `pdfTextEditor` TS code | Source for low-level text runs, fonts and CMaps. Move the shared parts into the new top-level shared folder James proposed, used by both the editor and the parser. |
| `docparse-advanced-addon` (Docling tier) | Not shipped as a pipeline. Docling runs as a corpus baseline; its layout model (heron, Apache-2.0, ONNX) is an upgrade option for our layout stage. |
| `docparse-extract-fields` | Port into the Extractor project, reworked onto the schema. |
| `docparse-editor-tools` | Keep the schema and endpoint shapes. Drop fill-template, smart-split and the rest from this scope. |
| Headless editor Node worker (`mcp-backend-text-editor` branch, never merged) | Revive the pattern (Java worker pool, NDJSON over stdio, lazy start) as the shared runtime. |

## The six questions

| Issue | Answer | Action |
| -- | -- | -- |
| ENG-1160 Parser/Extractor in a branch? | Yes, three July branches. Main has since diverged, so it is a port. | Disposition per branch in the table above. |
| ENG-1161 What fills `PortalExtractionDto`? | Nothing; always empty. | Extractor feeds it. |
| ENG-1162 Does DocParse keep positions? | Yes internally, dropped in `extractBlocks()`. | Don't expose from Java; the TS parser emits them natively. |
| ENG-1163 Chunking on Stirling Cloud AI? | Routes aren't marked `x-linked-instance`. | **Your call.** Recommend: mark parse and chunk routes; indexing stays self-hosted. |
| ENG-1164 Markdown handles tables/reading order? | Yes. Spec doesn't say so. | Fix the spec description now (small, independent). |
| ENG-1165 Smart Extract on an unpublished endpoint? | Nearest is Extract Fields on `docparse-extract-fields`. | Treat it as Smart Extract (tool 49); add jump-to-evidence in the Extractor project. |

## Follow-on projects

Nothing starts before mid-January: the sign project takes the next month.

### A. Shared PDF runtime (prerequisite)

- **In:** new top-level shared TS package folder; Node worker pool in Java (from the unmerged headless editor work); Node in the runtime stage of the Docker images (today it is build-stage only); James's JSON corpus test harness (PDF in, expected JSON out, runnable in browser, Node and later Rust).
- **Out:** any parser logic.
- **Done when:** a TS function runs identically in the browser and in a server worker, tested from the corpus harness; image size and worker RAM re-measured.
- **Also unlocks:** server-side non-AI classification (pipelines for users without AI) and James's find-and-replace API.
- RICE: Reach 3, Impact 1, Confidence 80%, Effort 2.5 = **0.96** (scored on what it unblocks).

### B. Parser

- **In:** schema v1; TS parser; `POST /api/v1/docparse/parse` returning schema JSON (Markdown optional, derived); `/ingest` chunks gain block ids and boxes; scanned PDFs go through existing OCR first.
- **Out:** non-PDF inputs, vision models (later, through an adapter), any third-party pipeline shipped whole.
- **In, behind the page check:** small ONNX models for layout, OCR and tables on flagged regions (PP-DocLayout, PP-OCRv5 mobile via RapidOCR, SLANet_plus; all Apache-2.0).
- **Done when:** every block has type, page, box and reading order; tables have cells; corpus scores at least match the Java converter on text, tables and headings (re-measured at project start, not quoted from August); published in the spec.
- **Depends on:** A.
- RICE: Reach 3, Impact 2, Confidence 80%, Effort 5 = **0.96**.

### C. Extractor

- **In:** port `docparse-extract-fields` onto the schema; `POST /api/v1/docparse/extract-fields` (JSON schema in, values with confidence and page plus box citations out); fill `PortalExtractionDto` for the review queue; Extract Fields tool with jump-to-evidence; math auditor as the totals check.
- **Out:** schema suggestion UI polish, templates, smart split.
- **Done when:** published endpoint; eval set (`evals.py`) passes an agreed accuracy bar; low-confidence fields show in the review queue.
- **Depends on:** B for boxes. Can start on text-only grounding in parallel.
- RICE: Reach 3, Impact 3, Confidence 80%, Effort 4 = **1.8**.

### Explicitly out (Matt's steps 3 to 6)

Non-PDF inputs inside the call, OCR engine direction and handwriting, SDKs/webhooks/async in the spec, buyer-runnable evals. Each is its own later project.

## Open for you

1. ENG-1163: should parse and chunk be available through Stirling Cloud AI?
2. Own the pipeline and adopt others' models per stage (vision models per page), shipping no third-party pipeline?
3. Owner: James for A and B (it overlaps his editor model)? Effort figures are estimates to confirm with him.
