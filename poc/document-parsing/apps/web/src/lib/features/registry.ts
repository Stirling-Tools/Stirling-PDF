export type FeatureId = "extract" | "ask" | "tag" | "searchable" | "redact" | "diff" | "trust";

export interface FeatureInfo {
  id: FeatureId;
  label: string;
  title: string;
  project: "A" | "B" | "C" | "D";
  tickets: string[];
  lead: string;
  ships: string;
  shortcut: string;
}

// One entry per demo; Architecture > Projects links here by project letter.
export const FEATURES: FeatureInfo[] = [
  {
    id: "extract",
    label: "Extractor",
    title: "Extract fields with citations",
    project: "C",
    tickets: ["ENG-1161", "ENG-1165"],
    lead: "Pick a JSON Schema, get values back with a confidence and a citation to the block or table cell. Click a value to see its evidence; low-confidence values wait in a review queue.",
    ships: "/extract on the spec: schema in, spec fields out ({value, confidence, citations}), feeding the Review queue with jump-to-evidence.",
    shortcut: "Deterministic matching over labels, key-value text, AcroForm fields and table cells. Confidence is a hand-set heuristic, not calibrated. The LLM path is wired but untested without a VLM endpoint.",
  },
  {
    id: "ask",
    label: "Ask the document",
    title: "Ask the document (RAG on spec chunks)",
    project: "B",
    tickets: ["ENG-1163"],
    lead: "Chunks come from the spec with block ids, so every hit cites boxes on the page. Hidden text never reaches a chunk.",
    ships: "Chunking on the spec with content-derived ids for Stirling Cloud AI (ENG-1163), plus hidden-text warnings in RAG output (Project D).",
    shortcut: "BM25 in the browser, retrieval only: no answer is generated. Blocks touched by hidden text are dropped whole, so a mixed block loses its visible words too; the product would drop hidden glyphs before blocks form. Invisible text over a full-page image is treated as an OCR layer and kept, so text injected into a scan's layer would get through.",
  },
  {
    id: "tag",
    label: "Auto-tag",
    title: "Auto-tag for accessibility",
    project: "D",
    tickets: [],
    lead: "A PDF/UA-style tag tree built from the blocks in reading order, next to the page. For the tagged sample, the author's own structure tree sits beside ours.",
    ships: "Parser output feeding PdfUaTagger, so auto-tagging starts from real headings, lists and table cells.",
    shortcut: "Preview only: writing a tagged PDF needs marked content in every content stream, which the POC does not do. Heading levels are renumbered without gaps, row 0 of a table becomes TH when the parse has no header flag, and figures get no alt text.",
  },
  {
    id: "searchable",
    label: "Searchable PDF",
    title: "Searchable PDF from a scan",
    project: "B",
    tickets: [],
    lead: "OCR the scan, write the words back as an invisible text layer, then prove it by running fast mode on the result.",
    ships: "The OCR stage of the parser writing a text layer, so OCR and 'make searchable' share one model and one output.",
    shortcut: "RapidOCR lines written with pypdf in render mode 3 using Helvetica with an estimated width, so selection boxes are close, not exact. The scanned-letter output is precomputed for offline use.",
  },
  {
    id: "redact",
    label: "Redact and fill",
    title: "Redact and pre-fill from extracted fields",
    project: "C",
    tickets: [],
    lead: "Pick field types to redact; the engine finds exact character boxes and returns a redacted PDF. Or pre-fill the onboarding form from values extracted out of the invoice.",
    ships: "Redaction and form fill driven by Extractor fields, with true glyph removal (as in the existing redaction pipeline).",
    shortcut: "Redaction rasterises every page at 150 dpi, so nothing but pixels survives (text layer, attachments and metadata are gone); an optional OCR pass makes the copy searchable again. Form fill uses pypdf.",
  },
  {
    id: "diff",
    label: "Version diff",
    title: "Block-level version diff",
    project: "A",
    tickets: [],
    lead: "Two versions of the invoice, diffed block by block and row by row: added, removed, changed and moved, coloured on both pages.",
    ships: "A compare tool on the spec. Content-derived block ids (review change 3) make the pairing exact instead of fuzzy.",
    shortcut: "Ids are positional today, so blocks pair by word overlap; 'moved' means the reading order changed.",
  },
  {
    id: "trust",
    label: "Trust report",
    title: "Hidden-text and trust report",
    project: "D",
    tickets: [],
    lead: "Per document: hidden text, how extractable the text layer is, signatures and attachments, with the embedded e-invoice checked against the page.",
    ships: "Typed facts in the spec (hidden text, fonts, signatures, attachments) shown as a trust card before anyone acts on a PDF.",
    shortcut: "Font and attachment facts come from pypdf in the engine (precomputed for the samples); signature validity is not checked, only presence.",
  },
];

export const featureById = (id: string | null) => FEATURES.find((f) => f.id === id) ?? FEATURES[0];
export const featuresForProject = (p: string) => FEATURES.filter((f) => f.project === p);
