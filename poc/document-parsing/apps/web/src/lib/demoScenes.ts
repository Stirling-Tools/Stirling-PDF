import type { LayoutModel, ModeId, Runtime, Sample } from "../types";

export interface DemoScene {
  title: string;
  say: string;
  sample?: string;
  mode?: ModeId;
  view?: "schemas" | "architecture" | "features";
  schemaEngine?: string;
  runtime?: Runtime;
  layoutModel?: LayoutModel;
  compareWith?: ModeId;
  tab?: string;
}

// Scene order follows the README demo script; ids match samples/manifest.json.
export const DEMO_SCENES: DemoScene[] = [
  { title: "Fast in the browser on the invoice", say: "Nothing leaves the laptop. Rules only, under a second.", sample: "invoice", mode: "fast", runtime: "browser", tab: "fields" },
  { title: "Same PDF, layout model alone", say: "What the layout model sees on its own: boxes and labels.", sample: "invoice", mode: "layout", layoutModel: "heron" },
  { title: "Combined auto", say: "Our pipeline: fast tier first, models only where needed.", sample: "invoice", mode: "auto", tab: "run" },
  { title: "Compare Docling vs auto", say: "Third-party baseline next to our combined result.", sample: "research-paper", mode: "docling", compareWith: "auto" },
  { title: "Reading order on a two-column paper", say: "XY-cut rules vs the order model. Turn on order arrows.", sample: "research-paper", mode: "order", tab: "run" },
  { title: "Tables: SLANet alone vs fast", say: "Spanning headers and merged cells, rendered back as HTML.", sample: "annual-report", mode: "tables", compareWith: "fast", tab: "tables" },
  { title: "Scanned letter: OCR alone", say: "No text layer at all; OCR rebuilds it with boxes.", sample: "scanned-letter", mode: "ocr" },
  { title: "Mixed pages: per-page routing", say: "Each page picks its own tier. See the Run tab bar.", sample: "mixed", mode: "auto", tab: "run" },
  { title: "Flat form: field detector", say: "No AcroForm, so fields must be found visually.", sample: "flat-form", mode: "forms", compareWith: "fast", tab: "fields" },
  { title: "Hidden prompt injection", say: "White, tiny and off-page text flagged before any AI sees it.", sample: "hidden-text", mode: "fast", runtime: "browser", tab: "facts" },
  { title: "PDF facts: attachments and metadata", say: "Native facts read without models: e-invoice XML attachment.", sample: "attachments", mode: "fast", runtime: "browser", tab: "facts" },
  { title: "Vision model alone", say: "A VLM reads the page; its text is matched back for boxes.", sample: "scanned-letter", mode: "vision", compareWith: "ocr" },
  { title: "Rules vs Lite vs Fat (1 of 2): Rules vs Lite", say: "Same page. Rules run free on any CPU; one 171 MB ONNX model adds layout labels.", sample: "research-paper", mode: "fast", runtime: "browser", compareWith: "layout", layoutModel: "heron" },
  { title: "Rules vs Lite vs Fat (2 of 2): Lite vs Fat", say: "Same page again. The Fat Docling pipeline next to the Lite model: weigh the extra detail against seconds per page.", sample: "research-paper", mode: "layout", layoutModel: "heron", compareWith: "docling" },
  { title: "Architecture: the full plan", say: "Beyond the demo: spec, engine contracts, pipeline, where it runs, Pi to GPU, projects, and the independent review.", view: "architecture", schemaEngine: "what" },
  { title: "Features: extract an invoice", say: "A JSON Schema in, values out with confidence and a citation to the block or table cell; the unsure ones wait in the review queue.", view: "features", schemaEngine: "extract" },
  { title: "Features: ask the memo", say: "BM25 over spec chunks with block citations; the hidden prompt-injection text never reaches a chunk.", view: "features", schemaEngine: "ask" },
  { title: "Features: auto-tag for accessibility", say: "A PDF/UA-style tag tree from the blocks, beside the author's own structure tree.", view: "features", schemaEngine: "tag" },
  { title: "Features: make a scan searchable", say: "OCR the scan, write an invisible text layer, and prove it with fast mode on the output.", view: "features", schemaEngine: "searchable" },
  { title: "Features: redact and pre-fill", say: "Redact emails, amounts and names from spec fields, or pre-fill the onboarding form from the invoice.", view: "features", schemaEngine: "redact" },
  { title: "Features: invoice version diff", say: "Two invoice versions diffed by block and table row: removed line, new total, moved terms, added note.", view: "features", schemaEngine: "diff" },
  { title: "Features: trust card for an e-invoice", say: "Hidden text, text layer, signatures and the embedded Factur-X XML checked against the page.", view: "features", schemaEngine: "trust" },
  { title: "Schemas: Docling vs ours", say: "What Docling knows, what we keep, convert or drop, and the v1.1 fields that would close the gap.", view: "schemas", schemaEngine: "docling" },
];

export function sceneSample(scene: DemoScene, samples: Sample[]): Sample | undefined {
  return scene.sample ? samples.find((s) => s.id === scene.sample) : undefined;
}
