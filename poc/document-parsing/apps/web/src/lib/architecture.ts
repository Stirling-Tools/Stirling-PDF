import type { GapId } from "./schemaMaps";
import type { TierId } from "./tiers";

// Mirrors poc/document-parsing/ARCHITECTURE.md and docs/fable-review.md (17 Dec 2026). Edit both together.

export type SectionId = "what" | "principles" | "spec" | "contracts" | "pipeline" | "runs" | "profiles" | "measured" | "projects" | "risks" | "review";

export const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: "what", label: "What we build" },
  { id: "principles", label: "Principles" },
  { id: "spec", label: "The spec" },
  { id: "contracts", label: "Engine contracts" },
  { id: "pipeline", label: "Pipeline" },
  { id: "runs", label: "Where it runs" },
  { id: "profiles", label: "Hardware profiles" },
  { id: "measured", label: "Measured" },
  { id: "projects", label: "Projects" },
  { id: "risks", label: "Risks" },
  { id: "review", label: "Review" },
];

export const PRODUCTS = [
  { name: "Parser", today: "Today we return a Markdown file.", job: "A PDF in, typed blocks out, in reading order, with a box on the page for each, tables as cells, confidence, and chunks that cite blocks." },
  { name: "Extractor", today: "Today nothing fills the Review queue.", job: "A JSON Schema in, values out, each with a confidence and a citation to the block or cell it came from; low scores go to the Review queue." },
];

export const EDGE = {
  title: "Our edge: we are PDF-native",
  body: "Image-first parsers throw away what is inside the file. We read it exactly:",
  items: ["form field values", "tagged structure", "bookmarks", "attachments (e-invoice XML)", "signatures", "hidden text: white, invisible, off-page, tiny (a prompt-injection defence for RAG)"],
};

export const PRINCIPLES = [
  { title: "One spec of our own", body: "A versioned JSON Schema. Blocks are the truth; Markdown, HTML and chunks are views. DoclingDocument maps in and is offered as an export." },
  { title: "We own the pipeline", body: "Page check, text layer, reading order, merge and assembly are ours." },
  { title: "Rent models per stage, not pipelines", body: "Small models add regions and labels. Vision models plug in per page. Docling, MinerU and Marker are baselines in the corpus, never shipped whole." },
  { title: "Text from the text layer when healthy", body: "Models never re-type text the PDF already has. OCR only where the page check says the text layer is missing or broken." },
  { title: "Fixed contract, pluggable everything else", body: "Spec, engine contracts and corpus change rarely. Engines, models, runtimes, routing rules and hardware profiles are configuration." },
  { title: "Licence gate", body: "Code and weights Apache-2.0, MIT or BSD, checked per file in CI. No AGPL, no revenue-capped weights (Surya, Marker), no non-commercial (MonkeyOCR v1). MinerU code has extra terms." },
];

export type SpecStage = "now" | "fix" | "later";

export const SPEC_STAGES: Record<SpecStage, string> = { now: "v1 now", fix: "v1 review fixes", later: "later (v1.x)" };

export interface SpecNode {
  name: string;
  note?: string;
  stage: SpecStage;
  gap?: GapId;
  children?: SpecNode[];
}

export const SPEC_TREE: SpecNode[] = [
  { name: "schema, version", stage: "now", note: "stirling.document 1.x" },
  { name: "open objects", stage: "fix", note: "Ignore unknown fields; additions are minor versions" },
  {
    name: "source",
    stage: "now",
    children: [
      { name: "file, pageCount", stage: "now" },
      { name: "parserVersion, contentHash, modelIds", stage: "fix", note: "Reproducibility and caching" },
    ],
  },
  { name: "pages[]", stage: "now", note: "page, width, height (points), rotation, engine, textLayer, confidence, route, ms" },
  {
    name: "blocks[]",
    stage: "now",
    children: [
      { name: "id", stage: "fix", note: "Content-derived: page + quantised box + text hash" },
      { name: "type, level, page, order, text, path", stage: "now" },
      { name: "box (0-1, top-left), boxSource", stage: "now" },
      { name: "regions[] {page, box}", stage: "fix", note: "Cross-page blocks, several boxes", gap: "regions" },
      { name: "relations[]", stage: "fix", note: "Caption of, list parent, key to value", gap: "relations" },
      { name: "checked", stage: "fix", note: "Checkbox value", gap: "checkbox" },
      { name: "confidence (band) + confidenceSource", stage: "fix", note: "High, medium, low; calibrated per engine" },
      {
        name: "cells[]",
        stage: "now",
        children: [
          { name: "row, col, rowSpan, colSpan, text, box", stage: "now" },
          { name: "header kind (column, row, both)", stage: "fix", gap: "headerKind" },
          { name: "boxSource", stage: "fix", note: "VLM gave 0 of 168 cell boxes" },
        ],
      },
      { name: "spans: words, fonts", stage: "later", gap: "spans" },
      { name: "figure payload: crops, chart data", stage: "later", gap: "figure" },
    ],
  },
  { name: "facts", stage: "fix", note: "Typed: our moat (AcroForm, outline, attachments, signatures, hidden text)" },
  { name: "fields", stage: "fix", note: "Typed: the Extractor product (value, confidence, citations)" },
  { name: "per-stage confidence breakdown", stage: "later", gap: "pageScores" },
  { name: "run", stage: "now" },
];

export const CONTRACTS = [
  {
    name: "Stage engine",
    who: "Layout, table structure, OCR, form fields",
    traits: "Stateless, batchable, ONNX",
    signature: "stage(region: PageImage, opts): Promise<Array<{ box; label; score; cells? }>>",
    tier: "lite" as TierId,
  },
  {
    name: "Page engine",
    who: "Vision models, a Docling baseline",
    traits: "Whole page in, full page of spec blocks out",
    signature: "page(page: PageInput): Promise<{ page: Page; blocks: Block[] }>",
    tier: "fat" as TierId,
  },
  {
    name: "Document assembly",
    who: "Ours only",
    traits: "Body font size, repeated headers and footers, heading tiers and paths, cross-page stitching, one reading-order pass, ids, confidence bands, views",
    signature: "assemble(pages: PageResult[]): StirlingDocument",
    tier: "rules" as TierId,
  },
];

export const CONTRACT_NOTE = "Every engine declares capabilities, licence, model ids and a measured cost per hardware profile. Cost picks a profile's defaults offline, never at request time, so the same PDF gives the same output on every node.";

export interface PipeNode {
  id: string;
  label: string;
  sub: string;
  tier: TierId | "ours";
}

export const PIPE_MAIN: PipeNode[] = [
  { id: "check", label: "Page check", sub: "scan? table? form? columns?", tier: "rules" },
  { id: "fast", label: "Fast tier", sub: "rules on the text layer", tier: "rules" },
];

export const PIPE_BRANCHES: Array<PipeNode & { when: string }> = [
  { id: "ocr", label: "OCR stage + layout", sub: "RapidOCR, heron", tier: "lite", when: "scan or broken text" },
  { id: "table", label: "Table stage", sub: "SLANet, table region only", tier: "lite", when: "table suspected" },
  { id: "form", label: "Form-field stage", sub: "FFDetr adds fields", tier: "lite", when: "form, no AcroForm" },
  { id: "vision", label: "Vision page engine", sub: "that page only", tier: "fat", when: "still low, vision on" },
];

export const PIPE_TAIL: PipeNode[] = [
  { id: "merge", label: "Merge", sub: "regions and labels; text stays", tier: "ours" },
  { id: "order", label: "Reading order", sub: "one pass after merge", tier: "ours" },
  { id: "assembly", label: "Assembly", sub: "document passes, ids, bands", tier: "ours" },
  { id: "spec", label: "Spec JSON", sub: "stirling.document", tier: "ours" },
  { id: "views", label: "Views", sub: "Markdown, chunks, HTML", tier: "ours" },
];

export const PIPE_NOTES = [
  { title: "Merge rules (design and test before more models)", body: "Models contribute regions and labels; text comes from the text layer; a model never replaces a whole page when the fast tier is healthy (the POC's auto does, and loses heading levels); added fields and tables take their place in reading order." },
  { title: "Confidence", body: "Engines report unlike things. v1 ships coarse bands (high, medium, low) plus confidenceSource, calibrated per engine on the corpus; Review thresholds on bands." },
  { title: "Operations", body: "Per-page status (ok, degraded, failed); page events streamed then a final document; cache key = content hash + spec version + engine and model versions + options; defined behaviour for encrypted and damaged files." },
];

export const RUNTIMES = [
  { runtime: "Java + JPDFium (backend, desktop)", today: "AdvancedPdfMarkdownConverter (about 25 layout classes), onnxruntime-java 1.30 with a model manager for FFDetr", role: "See decision 1" },
  { runtime: "TypeScript (browser, Node)", today: "Editor on PDFium WASM; this POC's fast parser on pdf.js", role: "Browser parsing, the editor's read model" },
  { runtime: "Python engine", today: "AI engine, DocParse routes", role: "Vision models and the Extractor (LLM)" },
];

export const DECISION_1 = {
  title: "Decision 1, reopened and partly measured: where the parser and the ONNX stages live",
  decided: "15-16 Dec: TypeScript in Node workers (desktop ships no Node), Rust later.",
  review: "Make the existing Java converter engine number one and run ONNX stages in Java, if JPDFium concurrency holds. Measured: its global lock keeps the advanced converter at 171 pages/s warm on 1 thread and 182 on 16.",
  recommendation: "Settled: PDFium as an instance pool with page-level jobs, ONNX stages in-process, TypeScript for the browser and editor. Open: (a) a JPDFium pool running the existing converter, no port, or (b) a Rust core with the pool and a port of its rules. Next test: prototype (a) and compare with the Rust pool.",
  measured: "One renamed PDFium copy per worker: 4,034 pages/s on 16 threads at 201 MB, against 645 for one locked copy, byte-identical on Windows and Linux. No lock: crashes, or silently wrong text on Linux. TS fast parser: 92 pages/s per thread, about 60% of it pdf.js operator lists. Details in bench/RESULTS.md.",
  either: "Either way, ONNX stages leave Python, so the non-AI path never needs the AI engine.",
};

export const PROFILES: Array<{ name: string; runs: string; tiers: TierId[] }> = [
  { name: "Raspberry Pi, small ARM", runs: "Fast tier only; SLANet and OCR stages if they measure acceptably; hard pages marked low or sent to a linked node", tiers: ["rules"] },
  { name: "Desktop", runs: "Fast tier; stages on demand if the model download is accepted", tiers: ["rules", "lite"] },
  { name: "CPU server", runs: "Fast tier plus all ONNX stages on flagged pages", tiers: ["rules", "lite"] },
  { name: "GPU server", runs: "Same, plus the vision page engine on low-confidence pages", tiers: ["rules", "lite", "fat"] },
  { name: "Cluster or Cloud", runs: "Mix per tenant; each stage scales on its own", tiers: ["rules", "lite", "fat"] },
];

export const PROFILE_NOTE = "Model sizes matter: heron 171 MB, PP-DocLayout_plus-L 130 MB, PP-DocLayoutV2 214 MB; only SLANet (about 7 MB) and OCR (about 32 MB) are small. Download on demand with sha256 checks from one catalogue generalised from FormDetectionModelManager. No Pi, ARM or GPU measurement exists yet.";

export const MEASURED = [
  { engine: "Stirling 3.5.0 /convert/pdf/markdown", speed: "0.018 s/page", notes: "No boxes; near zero on scans (NID 0.03).", caveat: "Run with DISABLE_ADDITIONAL_FEATURES=true, so it may have used the basic converter: re-run." },
  { engine: "Docling standard, CPU, 4 threads", speed: "2.0 s/page mean", notes: "Boxes on every block and cell; strong on scans." },
  { engine: "granite-docling-258M, CPU", speed: "29.4 s/page", notes: "Block boxes yes, cell boxes none." },
  { engine: "heron layout ONNX, bare onnxruntime", speed: "0.31 to 0.44 s/page", notes: "Same boxes in Python and Node (IoU 1.0); web wasm about 4x slower." },
  { engine: "SLANet_plus ONNX", speed: "25 to 45 ms/table", notes: "Clean on 2 of 4 table pages." },
];

export const MEASURED_CAVEAT = "Directional only: 14 and 6 single pages.";

export interface Ticket {
  id: string;
  title: string;
}

// Titles read from Linear on 17 Dec 2026.
export const TICKETS: Record<string, Ticket> = {
  "ENG-1160": { id: "ENG-1160", title: "Is Parser or Extractor work already in a branch or behind a flag?" },
  "ENG-1161": { id: "ENG-1161", title: "What fills the extracted fields in the review queue today?" },
  "ENG-1162": { id: "ENG-1162", title: "Does DocParse hold block positions internally?" },
  "ENG-1163": { id: "ENG-1163", title: "Why can't chunking run on Stirling Cloud AI?" },
  "ENG-1164": { id: "ENG-1164", title: "Does PDF to Markdown already handle tables and reading order?" },
  "ENG-1165": { id: "ENG-1165", title: "Is the Smart Extract tool built on an unpublished endpoint?" },
};

export const PROJECTS = [
  { id: "A", name: "Spec, corpus, evals", scope: "Spec v1 with the review's fixes; a real corpus (hundreds of multi-page documents, scans included); eval runner buyers can run; Pi, CPU and GPU runs.", estimate: "4 weeks", tickets: [] },
  { id: "B", name: "Parser", scope: "Engine one emits the spec (decision 1); page check; merge and reading-order rules; OCR, table and form-field stages; /parse and chunks with block ids.", estimate: "8 to 10 weeks TS-first; the Rust-core route is not estimated yet", tickets: ["ENG-1162", "ENG-1163", "ENG-1164"] },
  { id: "C", name: "Extractor", scope: "/extract on the spec, citations to blocks and cells, Review feed, jump to evidence.", estimate: "5 weeks", tickets: ["ENG-1161", "ENG-1165"] },
  { id: "D", name: "PDF-native wins", scope: "Typed facts; hidden-text warnings in RAG output; parser output feeds PdfUaTagger for auto-tagging.", estimate: "Alongside B", tickets: [] },
];

export const PROJECT_NOTES = ["ENG-1164 (describe what PDF to Markdown already does) ships now.", "Cloud AI chunking (ENG-1163): yes, once ids are content-derived."];

export const RISKS = [
  "A spec frozen too early",
  "Uncalibrated confidence driving Review",
  "Three server runtimes (Java, Node, Python)",
  "Image growth from large layout models",
  "A parity port that slips while competitors ship",
  "Routing that differs between nodes",
  "Claims resting on too few pages",
];

export const POC_VS_PLAN = "The POC proves the seams (spec, adapters, per-stage models, per-page routing, schema mapping). Its shortcuts: pdf.js stands in for PDFium, the auto merge is the naive version the review criticises, ids are positional, and the ONNX stages run in Python for speed of building.";

export const REVIEW = {
  by: "Fable 5.2, 17 Dec 2026. Read only; nothing was run.",
  verdict: "The strategy is right: own the spec and the assembly, rent models per stage, ship no third-party pipeline, judge on a corpus. The seam is proven. The plan is wrong in one large way: about 7.5 weeks go on porting a parser we already have into a third runtime before a buyer sees a box.",
  changes: [
    { title: "Make the existing Java converter engine number one", why: "Buyers get boxes and cells weeks sooner; it becomes the corpus oracle (review estimate 3 to 4 weeks).", status: "open" as const },
    { title: "Run ONNX stages in Java on the form-detection stack", why: "One fewer runtime on the non-AI path; desktop gets the model tier. Adopted either way: ONNX stages leave Python.", status: "open" as const },
    { title: "Fix the spec before publishing", why: "Open-object versioning, content-derived ids, regions, relations, typed facts and fields, provenance.", status: "adopted" as const },
    { title: "Write merge, reading-order and confidence rules first", why: "The only part that is ours; today it is 154 lines of page replacement.", status: "adopted" as const },
    { title: "Ship the corpus and eval runner publicly with v1", why: "Every strong claim currently rests on 14 single pages.", status: "adopted" as const },
  ],
  unsupported: [
    "\"Fast tier handles most pages\": no routing-rate measurement; the TS parser has no accuracy score.",
    "\"PDFium WASM in browser and Node\": the POC is pdf.js.",
    "\"One process each\": the POC pool is worker_threads; the Python engine serialises on a lock.",
    "\"Page at a time, flat memory\": the fast tier needs document passes.",
    "\"Every block has a box, every cell its own box\": both optional; the VLM gave 0 of 168 cell boxes.",
    "\"id is stable\", \"extra is typed\", confidence \"per word\": none is true in the schema.",
    "Profiles slide says \"Docling on hard pages, today's default\", against \"no third-party pipeline ships\".",
    "SLANet clean on 2 of 4 table pages; multi-page input untested everywhere.",
    "Stale: the sources slide still says \"nothing external was run\".",
  ],
};
