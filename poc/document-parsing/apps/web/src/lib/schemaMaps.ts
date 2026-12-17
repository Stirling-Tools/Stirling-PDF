import type { TierId } from "./tiers";

export type MapStatus = "kept" | "renamed" | "converted" | "dropped" | "added";
export type GapId = "regions" | "relations" | "checkbox" | "headerKind" | "pageScores" | "spans" | "figure";

export interface FieldMap {
  native: string | null; // null: the field only exists in our spec
  ours: string | null; // null: nowhere in our spec; paths are checked against the schema by a test
  status: MapStatus;
  note: string;
  gap?: GapId;
}

export interface EngineSchema {
  id: string;
  name: string;
  tier: TierId | "reference";
  engineIds: string[]; // values of blocks[].engine this engine produces
  format: string;
  summary: string;
  sources: string[]; // where the native names were read, never guessed
  nativeSnippet: string;
  oursSnippet: string;
  rows: FieldMap[];
}

export const STATUS_INFO: Record<MapStatus, { label: string; hint: string }> = {
  kept: { label: "kept", hint: "Same name, same meaning" },
  renamed: { label: "renamed", hint: "Same value under our name" },
  converted: { label: "converted", hint: "Value changed: units, origin, shape or vocabulary" },
  dropped: { label: "dropped", hint: "Native data our v1 spec cannot hold" },
  added: { label: "added by us", hint: "Ours only: provenance, order, text, timing" },
};

export const STATUS_ORDER: MapStatus[] = ["kept", "renamed", "converted", "dropped", "added"];

// Rows every engine gains from our assembly code (engine/app/spec.py block() and page_entry()).
const ASSEMBLY: FieldMap[] = [
  { native: null, ours: "blocks[].engine", status: "added", note: "Which engine produced the block" },
  { native: null, ours: "blocks[].boxSource", status: "added", note: "engine, matched or none" },
  { native: null, ours: "pages[].route", status: "added", note: "Why this page went where it went" },
  { native: null, ours: "pages[].ms", status: "added", note: "Wall time per page, timed by us" },
  { native: null, ours: "run", status: "added", note: "Mode, runtime, engines used, notes" },
];

const DOCLING: EngineSchema = {
  id: "docling",
  name: "Docling (standard pipeline)",
  tier: "fat",
  engineIds: ["docling"],
  format: "DoclingDocument JSON plus the ConversionResult confidence report",
  summary: "Richest native model. A tree of refs with several boxes per item, captions linked to tables and figures, and a per-page score breakdown. We flatten it into ordered blocks.",
  sources: ["docling-core types/doc/document.py, items/*.py, base.py", "engine/app/docling_map.py (from bakeoff/adapters/docling_to_spec.py)", "docling ConfidenceReport fields, read in the sidecar image"],
  nativeSnippet: `{
  "schema_name": "DoclingDocument",
  "texts": [{
    "self_ref": "#/texts/4",
    "label": "section_header",
    "level": 1,
    "prov": [{
      "page_no": 1,
      "bbox": { "l": 72.0, "t": 701.5, "r": 310.2,
                "b": 686.1, "coord_origin": "BOTTOMLEFT" },
      "charspan": [0, 15]
    }],
    "orig": "1 Introduction",
    "text": "1 Introduction"
  }],
  "tables": [{ "data": { "table_cells": [{
    "start_row_offset_idx": 0, "start_col_offset_idx": 0,
    "row_span": 1, "col_span": 2, "text": "Region",
    "column_header": true, "row_header": false,
    "bbox": { "coord_origin": "TOPLEFT", ... } }] } }]
}`,
  oursSnippet: `{
  "id": "texts-4",
  "type": "heading",
  "level": 1,
  "page": 1,
  "order": 3,
  "text": "1 Introduction",
  "box": { "left": 0.1176, "top": 0.1135,
           "width": 0.3893, "height": 0.0195 },
  "boxSource": "engine",
  "engine": "docling"
}
cells: { "row": 0, "col": 0, "rowSpan": 1, "colSpan": 2,
         "text": "Region", "header": true, "box": {...} }`,
  rows: [
    { native: "schema_name", ours: "schema", status: "renamed", note: "Constant: stirling.document" },
    { native: "version", ours: "extra", status: "renamed", note: "Kept as extra.docling.docling_schema_version" },
    { native: "origin.filename", ours: "source.file", status: "renamed", note: "" },
    { native: "origin.mimetype, origin.binary_hash", ours: null, status: "dropped", note: "No use for them yet" },
    { native: "pages{n}.page_no", ours: "pages[].page", status: "renamed", note: "" },
    { native: "pages{n}.size.width / height", ours: "pages[].width", status: "renamed", note: "Points, unchanged" },
    { native: "pages{n}.image", ours: null, status: "dropped", note: "" },
    { native: "body / furniture tree of $ref children", ours: "blocks[].order", status: "converted", note: "Tree walked furniture first, then body, into one flat ordered list" },
    { native: "groups[] (list, key_value_area)", ours: null, status: "dropped", note: "Flattened; list nesting depth lost", gap: "relations" },
    { native: "self_ref", ours: "blocks[].id", status: "converted", note: "#/texts/4 becomes texts-4" },
    { native: "label", ours: "blocks[].type", status: "converted", note: "section_header to heading, picture and chart to figure, document_index to table" },
    { native: "label checkbox_selected / checkbox_unselected", ours: "blocks[].type", status: "converted", note: "Both become checkbox; the state is lost", gap: "checkbox" },
    { native: "prov[0].page_no", ours: "blocks[].page", status: "renamed", note: "" },
    { native: "prov[].bbox (BOTTOMLEFT points)", ours: "blocks[].box", status: "converted", note: "Flipped per bbox on its own coord_origin, divided by page size into 0-1 top-left" },
    { native: "prov[1..] (more boxes)", ours: "blocks[].box", status: "converted", note: "Unioned into one box; a second region on another page is dropped", gap: "regions" },
    { native: "prov[].charspan", ours: null, status: "dropped", note: "", gap: "regions" },
    { native: "text", ours: "blocks[].text", status: "kept", note: "" },
    { native: "orig", ours: null, status: "dropped", note: "Untreated text" },
    { native: "formatting, hyperlink", ours: null, status: "dropped", note: "No style or link per run of text", gap: "spans" },
    { native: "level (SectionHeaderItem)", ours: "blocks[].level", status: "kept", note: "Clamped to 1-6" },
    { native: "enumerated, marker (ListItem)", ours: null, status: "dropped", note: "", gap: "relations" },
    { native: "captions[], footnotes[], references[]", ours: null, status: "dropped", note: "Emitted as separate blocks after the table or figure; the link is lost", gap: "relations" },
    { native: "parent, children", ours: "blocks[].path", status: "converted", note: "Heading breadcrumbs rebuilt from the walk" },
    { native: "data.table_cells[].start_row_offset_idx", ours: "blocks[].cells[].row", status: "renamed", note: "" },
    { native: "data.table_cells[].start_col_offset_idx", ours: "blocks[].cells[].col", status: "renamed", note: "" },
    { native: "row_span, col_span", ours: "blocks[].cells[].rowSpan", status: "renamed", note: "And colSpan" },
    { native: "end_row_offset_idx, end_col_offset_idx", ours: null, status: "dropped", note: "Derivable from start + span" },
    { native: "column_header | row_header", ours: "blocks[].cells[].header", status: "converted", note: "OR'd into one boolean", gap: "headerKind" },
    { native: "row_section", ours: null, status: "dropped", note: "", gap: "headerKind" },
    { native: "table_cells[].bbox (TOPLEFT points)", ours: "blocks[].cells[].box", status: "converted", note: "No flip: cell boxes are top-left while prov boxes are bottom-left" },
    { native: "fillable", ours: null, status: "dropped", note: "" },
    { native: "num_rows, num_cols", ours: null, status: "dropped", note: "Derivable from cells" },
    { native: "pictures[].annotations, meta, image", ours: null, status: "dropped", note: "Classification, chart data and the crop", gap: "figure" },
    { native: "key_value_items[], form_items[]", ours: null, status: "dropped", note: "Not walked", gap: "relations" },
    { native: "confidence.pages{n}.mean_score", ours: "pages[].confidence", status: "converted", note: "One number per page, clamped 0-1" },
    { native: "confidence.pages{n}.parse / layout / table / ocr_score", ours: "extra", status: "renamed", note: "Whole report kept in extra.docling.confidence only", gap: "pageScores" },
    { native: "parse_score null, ocr_score set", ours: "pages[].textLayer", status: "converted", note: "Derived: native when parse_score is set, else ocr" },
    { native: null, ours: "blocks[].confidence", status: "added", note: "Left empty: no per-block score in the exported JSON" },
    ...ASSEMBLY,
  ],
};

const HERON: EngineSchema = {
  id: "heron",
  name: "docling-layout-heron (ONNX)",
  tier: "lite",
  engineIds: ["layout-heron"],
  format: "Three ONNX output tensors: labels [B,300], boxes [B,300,4], scores [B,300]",
  summary: "Boxes and labels only. No text, no order, no levels. We add the text from the PDF and the order from XY-cut.",
  sources: ["onnxruntime session inputs and outputs, read in the engine container", "heron/config.json id2label (17 labels)", "engine/app/models/layout.py"],
  nativeSnippet: `inputs:  images uint8 [1,3,640,640]
         orig_target_sizes int64 [1,2] = [W_px, H_px]
outputs: labels [1,300]   -> 7
         boxes  [1,300,4] -> [151.0, 268.4, 917.1, 315.0]
         scores [1,300]   -> 0.93
config.json id2label["7"] = "section_header"`,
  oursSnippet: `{
  "type": "heading",
  "page": 1,
  "order": 3,
  "text": "1 Introduction",
  "box": { "left": 0.1176, "top": 0.1135, ... },
  "confidence": 0.93,
  "engine": "layout-heron",
  "boxSource": "engine"
}
extra["layout-heron"].rawLabels: [{ "label": "section_header", ... }]`,
  rows: [
    { native: "labels[i] via id2label", ours: "blocks[].type", status: "converted", note: "17 labels onto our 18 types; the raw label stays in extra" },
    { native: "id2label checkbox_selected / unselected", ours: "blocks[].type", status: "converted", note: "Both become checkbox", gap: "checkbox" },
    { native: "boxes[i] (original-image pixels)", ours: "blocks[].box", status: "converted", note: "Input is 640x640 but boxes come back in render pixels; divided by render scale, then by page size" },
    { native: "scores[i]", ours: "blocks[].confidence", status: "kept", note: "Threshold 0.3, then our overlap dedupe" },
    { native: "queries below threshold", ours: null, status: "dropped", note: "300 queries in, tens out" },
    { native: "raw label", ours: "extra", status: "renamed", note: "extra[engine].rawLabels" },
    { native: null, ours: "blocks[].text", status: "added", note: "PDF text-layer chars inside the box (OCR lines on scans)" },
    { native: null, ours: "blocks[].order", status: "added", note: "XY-cut over the boxes" },
    { native: null, ours: "blocks[].level", status: "added", note: "Not produced: the model has no heading levels" },
    ...ASSEMBLY,
  ],
};

const PP_PLUS: EngineSchema = {
  id: "pp-plus",
  name: "PP-DocLayout_plus-L (ONNX)",
  tier: "lite",
  engineIds: ["layout-pp"],
  format: "ONNX output fetch_name_0 [N,6] rows: class, score, x1, y1, x2, y2",
  summary: "Same job as heron with a finer 20-label vocabulary that we have to fold into ours.",
  sources: ["onnxruntime outputs and inference.yml label_list, read in the engine container", "engine/app/models/layout.py PP_MAP"],
  nativeSnippet: `inputs:  im_shape [1,2], image [1,3,800,800], scale_factor [1,2]
fetch_name_0 row: [0, 0.91, 151.0, 268.4, 917.1, 315.0]
label_list[0] = "paragraph_title"
labels: abstract, aside_text, reference_content, figure_title,
        doc_title, number, seal, chart, formula_number, ...`,
  oursSnippet: `{
  "type": "heading",
  "box": { "left": 0.1176, ... },
  "confidence": 0.91,
  "engine": "layout-pp"
}`,
  rows: [
    { native: "row[0] class id via label_list", ours: "blocks[].type", status: "converted", note: "paragraph_title to heading, doc_title to title, figure_title to caption, number to page_number" },
    { native: "abstract, aside_text, reference, content", ours: "blocks[].type", status: "converted", note: "All become paragraph; the finer role is lost" },
    { native: "image, chart, seal", ours: "blocks[].type", status: "converted", note: "All become figure", gap: "figure" },
    { native: "formula_number", ours: "blocks[].type", status: "converted", note: "Becomes other" },
    { native: "row[1] score", ours: "blocks[].confidence", status: "kept", note: "Threshold 0.5" },
    { native: "row[2..5] x1, y1, x2, y2 (render pixels)", ours: "blocks[].box", status: "converted", note: "scale_factor undoes the 800x800 resize; then points, then 0-1" },
    { native: "fetch_name_1 (box count)", ours: null, status: "dropped", note: "" },
    { native: null, ours: "blocks[].text", status: "added", note: "PDF text inside the box" },
    { native: null, ours: "blocks[].order", status: "added", note: "XY-cut" },
    ...ASSEMBLY,
  ],
};

const PP_V2: EngineSchema = {
  id: "pp-v2",
  name: "PP-DocLayoutV2 order head (ONNX)",
  tier: "lite",
  engineIds: ["order-pp"],
  format: "ONNX output fetch_name_0 [N,8]: class, score, x1, y1, x2, y2 and two order columns",
  summary: "Layout plus a learned reading order. We keep its order next to our XY-cut order and report agreement.",
  sources: ["onnxruntime outputs and inference.yml label_list (25 labels), read in the engine container", "engine/app/modes/order.py, models/layout.py"],
  nativeSnippet: `fetch_name_0 row:
[17, 0.88, 151.0, 268.4, 917.1, 315.0, 2.0, 0.0]
  class score  x1     y1     x2     y2  c6   c7
order = sort rows by (c6, c7)`,
  oursSnippet: `"order": 3,
run.compare: {
  "orders": { "order-xycut": ["p1-...", ...],
              "order-pp":    ["p1-...", ...] },
  "agreement": 0.98
}
extra["order-pp"].boxes: [{ "rank": 3, "label": ... }]`,
  rows: [
    { native: "columns 6 and 7", ours: "blocks[].order", status: "converted", note: "Sort key turned into a rank" },
    { native: "columns 6 and 7", ours: "run", status: "converted", note: "run.compare.orders[order-pp] next to order-xycut" },
    { native: "class id via label_list", ours: "extra", status: "renamed", note: "extra[order-pp].boxes[].label" },
    { native: "score", ours: "extra", status: "renamed", note: "extra[order-pp].boxes[].score" },
    { native: "x1..y2", ours: null, status: "dropped", note: "Matched to heron boxes; the block keeps heron's box" },
    { native: null, ours: "run", status: "added", note: "run.compare.agreement: pairwise same-order share" },
    ...ASSEMBLY,
  ],
};

const SLANET: EngineSchema = {
  id: "slanet",
  name: "SLANet_plus (ONNX)",
  tier: "lite",
  engineIds: ["table-slanet"],
  format: "HTML structure tokens plus one 8-value polygon per cell token",
  summary: "Gives table structure as HTML tokens. We replay them into a cell grid with spans and fill cell text from the PDF.",
  sources: ["onnxruntime outputs, read in the engine container", "inference.yml PostProcess.character_dict", "engine/app/models/slanet.py, modes/tables.py"],
  nativeSnippet: `fetch_name_1 [1,T,50]  token probabilities
  -> <thead> <tr> <td colspan="2" > </td> <td></td> </tr> </thead>
     <tbody> <tr> <td></td> ...
fetch_name_0 [1,T,8]   x1,y1 .. x4,y4 per <td>,
                       normalised to the 488 px padded square`,
  oursSnippet: `"cells": [
  { "row": 0, "col": 0, "rowSpan": 1, "colSpan": 2,
    "header": true, "text": "Region",
    "box": { "left": 0.12, "top": 0.31, ... } },
  { "row": 0, "col": 2, ... }
]`,
  rows: [
    { native: "<tr>, <td>, <td></td> token stream", ours: "blocks[].cells[].row", status: "converted", note: "Replayed through an occupancy grid so spans push later cells right" },
    { native: "colspan=\"n\" / rowspan=\"n\" tokens", ours: "blocks[].cells[].colSpan", status: "converted", note: "And rowSpan" },
    { native: "<thead> context", ours: "blocks[].cells[].header", status: "converted", note: "Header only by position in thead", gap: "headerKind" },
    { native: "fetch_name_0 polygon (4 corners, normalised)", ours: "blocks[].cells[].box", status: "converted", note: "Times the crop's long side, plus crop offset, to points, to 0-1; corners become an axis-aligned box" },
    { native: "token probabilities", ours: null, status: "dropped", note: "No per-cell confidence" },
    { native: "</td>, <tbody>, wrapper tokens", ours: null, status: "dropped", note: "Structure only" },
    { native: null, ours: "blocks[].cells[].text", status: "added", note: "PDF words assigned by centre-in-cell" },
    { native: null, ours: "blocks[].box", status: "added", note: "Table region from the layout model or the fast tier" },
    ...ASSEMBLY,
  ],
};

const RAPIDOCR: EngineSchema = {
  id: "rapidocr",
  name: "RapidOCR (PP-OCRv6 small, ONNX)",
  tier: "lite",
  engineIds: ["ocr-rapid"],
  format: "RapidOCROutput: boxes, txts, scores, word_results, elapse",
  summary: "Line text with quads. We make one paragraph block per line and keep words and line groups in extra.",
  sources: ["rapidocr RapidOCROutput dataclass fields, read in the engine container", "engine/app/models/ocr.py, modes/ocr.py"],
  nativeSnippet: `RapidOCROutput(
  boxes=[[[102,388],[930,388],[930,421],[102,421]], ...],
  txts=("Dear Ms Patel,", ...),
  scores=(0.97, ...),
  word_results=((("Dear", 0.98, quad), ...), ...),
  elapse_list=[...], elapse=0.41, img=..., viser=...)`,
  oursSnippet: `{
  "type": "paragraph",
  "text": "Dear Ms Patel,",
  "box": { "left": 0.069, "top": 0.231, ... },
  "confidence": 0.97,
  "engine": "ocr-rapid"
}
pages[].textLayer: "ocr"
extra["ocr-rapid"].pages[].words / paragraphs`,
  rows: [
    { native: "boxes[i] (4-point quad, pixels)", ours: "blocks[].box", status: "converted", note: "Quad to axis-aligned box; rotation angle lost" },
    { native: "txts[i]", ours: "blocks[].text", status: "renamed", note: "" },
    { native: "scores[i]", ours: "blocks[].confidence", status: "renamed", note: "" },
    { native: "word_results", ours: "extra", status: "converted", note: "extra[ocr-rapid].pages[].words with 0-1 boxes", gap: "spans" },
    { native: "elapse, elapse_list", ours: null, status: "dropped", note: "We time pages ourselves" },
    { native: "img, viser", ours: null, status: "dropped", note: "" },
    { native: null, ours: "blocks[].type", status: "added", note: "Always paragraph: OCR has no roles" },
    { native: null, ours: "pages[].textLayer", status: "added", note: "ocr" },
    { native: null, ours: "pages[].confidence", status: "added", note: "Mean of line scores" },
    { native: null, ours: "extra", status: "added", note: "Line-to-paragraph groups as block ids" },
    ...ASSEMBLY,
  ],
};

const FFDETR: EngineSchema = {
  id: "ffdetr",
  name: "FFDetr int8 (RF-DETR, ONNX)",
  tier: "lite",
  engineIds: ["forms-ffdetr"],
  format: "dets [1,300,4] centre boxes and labels [1,300,4] logits (3 classes + no-object)",
  summary: "Finds where fields are on flat forms. No names, no values, no checkbox state. Same decoder as Stirling's RfDetr.java.",
  sources: ["app/proprietary/.../formdetection/inference/RfDetr.java, Yolo.java (Detection record)", "onnxruntime outputs, read in the engine container", "engine/app/models/ffdetr.py, modes/forms.py"],
  nativeSnippet: `input [1,3,1024,1024]
dets   [1,300,4] -> [cx, cy, w, h] normalised  [0.41, 0.22, 0.30, 0.03]
labels [1,300,4] -> logits [text, checkbox, signature, no-object]
Stirling Java: Detection(classId, score, x, y, w, h)`,
  oursSnippet: `{
  "type": "form_field",
  "text": "",
  "box": { "left": 0.26, "top": 0.205, ... },
  "confidence": 0.91,
  "engine": "forms-ffdetr"
}
run.compare.acroform: { "fields": [...], ... }`,
  rows: [
    { native: "labels logits, sigmoid, argmax", ours: "blocks[].type", status: "converted", note: "text to form_field, checkbox to checkbox, signature to signature" },
    { native: "best sigmoid score", ours: "blocks[].confidence", status: "converted", note: "Threshold 0.3, class-agnostic NMS 0.45" },
    { native: "no-object column", ours: null, status: "dropped", note: "" },
    { native: "dets cx, cy, w, h (normalised)", ours: "blocks[].box", status: "converted", note: "Centre form to corners, undo the 1024 stretch and render scale, to 0-1" },
    { native: "checkbox class (no state output)", ours: null, status: "dropped", note: "The model finds boxes, not ticks; the spec has no field for a state anyway", gap: "checkbox" },
    { native: null, ours: "blocks[].text", status: "added", note: "Any PDF text inside the field" },
    { native: null, ours: "run", status: "added", note: "run.compare.acroform: detections vs the real AcroForm widgets" },
    ...ASSEMBLY,
  ],
};

const VISION: EngineSchema = {
  id: "vision",
  name: "granite-docling-258M (VLM)",
  tier: "fat",
  engineIds: ["vision"],
  format: "DocTags text, converted to a DoclingDocument inside the docling sidecar",
  summary: "Writes the page as DocTags with locations on a 0-500 grid. Docling turns that into its document; we then use the Docling adapter unchanged.",
  sources: ["bakeoff RESULTS.md section 9 (raw DocTags inspected)", "engine/app/modes/vision.py, docling_map.py"],
  nativeSnippet: `<doctag><otsl><loc_44><loc_34><loc_456><loc_135>
  <fcel>Year<fcel>Revenue<nl>...
</otsl>
<section_header_level_1><loc_60><loc_150>...
  (0-500 grid, converted by docling to TOPLEFT points)`,
  oursSnippet: `{
  "type": "table",
  "box": { "left": 0.088, "top": 0.068, ... },
  "boxSource": "engine",
  "cells": [{ "row": 0, "col": 0, "text": "Year" }],
  "engine": "vision"
}`,
  rows: [
    { native: "<loc_x0><loc_y0><loc_x1><loc_y1> (0-500 grid)", ours: "blocks[].box", status: "converted", note: "Docling maps the grid to page points; our adapter to 0-1" },
    { native: "element tags", ours: "blocks[].type", status: "converted", note: "Through docling labels, then our label map" },
    { native: "OTSL tokens fcel, ecel, lcel, ucel, xcel, nl", ours: "blocks[].cells[].row", status: "converted", note: "Grid replayed into rows, columns and spans" },
    { native: "OTSL ched, rhed, srow", ours: "blocks[].cells[].header", status: "converted", note: "Three header kinds into one boolean", gap: "headerKind" },
    { native: "OTSL cell locations", ours: "blocks[].cells[].box", status: "dropped", note: "OTSL has no per-cell location: 0 of 168 cells had a box in the bake-off" },
    { native: null, ours: "blocks[].confidence", status: "added", note: "Left empty: the VLM gives no confidence of any kind" },
    { native: "OpenAI backend Markdown", ours: "blocks[].boxSource", status: "converted", note: "Text matched back to the PDF text layer: matched" },
    ...ASSEMBLY,
  ],
};

const FAST: EngineSchema = {
  id: "fast",
  name: "Fast rules (ours)",
  tier: "rules",
  engineIds: ["fast"],
  format: "stirling.document v1 directly",
  summary: "Our own TypeScript tier emits the spec natively, plus PDF facts no model sees: AcroForm fields, outline, attachments, hidden text.",
  sources: ["packages/fast-parser", "spec/stirling-document.schema.json"],
  nativeSnippet: `parsePdf(bytes) -> stirling.document v1
facts: { metadata, outline, formFields, attachments,
         links, signatures, hiddenText, tagged }`,
  oursSnippet: `(identical)`,
  rows: [
    { native: "blocks[]", ours: "blocks[]", status: "kept", note: "Spec-native" },
    { native: "pages[]", ours: "pages[]", status: "kept", note: "" },
    { native: "facts", ours: "facts", status: "kept", note: "Hidden text, AcroForm, outline, attachments" },
    { native: "fields", ours: "fields", status: "kept", note: "Values with citations" },
  ],
};

const UNSTRUCTURED: EngineSchema = {
  id: "unstructured",
  name: "Unstructured",
  tier: "reference",
  engineIds: [],
  format: "List of elements: type, element_id, text, metadata",
  summary: "Reference only: mapped from source, not run. Flat list like ours, with a parent_id link and HTML for tables.",
  sources: ["unstructured/documents/elements.py (Element.to_dict, ElementMetadata, ElementType)", "unstructured/documents/coordinates.py"],
  nativeSnippet: `{
  "type": "Title",
  "element_id": "5ef1d1...",
  "text": "1 Introduction",
  "metadata": {
    "page_number": 1,
    "parent_id": "a91c...",
    "category_depth": 0,
    "detection_class_prob": 0.93,
    "coordinates": { "points": [[..],[..],[..],[..]],
      "system": "PixelSpace",
      "layout_width": 1700, "layout_height": 2200 },
    "text_as_html": "<table>...</table>"
  }
}`,
  oursSnippet: `{ "id": "5ef1d1...", "type": "heading", "page": 1,
  "text": "1 Introduction",
  "box": { "left": ..., "top": ... },
  "confidence": 0.93 }`,
  rows: [
    { native: "element_id", ours: "blocks[].id", status: "renamed", note: "" },
    { native: "type (ElementType)", ours: "blocks[].type", status: "converted", note: "Title, NarrativeText, ListItem, Table, FigureCaption, Header, Footer, Formula..." },
    { native: "type CheckBoxChecked / CheckBoxUnchecked", ours: "blocks[].type", status: "converted", note: "State lost", gap: "checkbox" },
    { native: "text", ours: "blocks[].text", status: "kept", note: "" },
    { native: "metadata.page_number", ours: "blocks[].page", status: "renamed", note: "" },
    { native: "metadata.coordinates.points + system + layout_width/height", ours: "blocks[].box", status: "converted", note: "PixelSpace is top-left, PointSpace is bottom-left: flip per system" },
    { native: "metadata.detection_class_prob", ours: "blocks[].confidence", status: "renamed", note: "" },
    { native: "metadata.detection_origin", ours: "blocks[].engine", status: "renamed", note: "" },
    { native: "metadata.category_depth", ours: "blocks[].level", status: "converted", note: "Depth to heading level (mapping not verified)" },
    { native: "metadata.text_as_html", ours: "blocks[].cells[].row", status: "converted", note: "Parse the HTML into cells" },
    { native: "metadata.parent_id", ours: null, status: "dropped", note: "", gap: "relations" },
    { native: "metadata.key_value_pairs", ours: null, status: "dropped", note: "", gap: "relations" },
    { native: "metadata.emphasized_text_contents, link_urls", ours: null, status: "dropped", note: "", gap: "spans" },
    { native: "metadata.image_path, image_url, image_mime_type", ours: null, status: "dropped", note: "", gap: "figure" },
    { native: "metadata.languages, filetype, last_modified", ours: null, status: "dropped", note: "" },
    { native: null, ours: "blocks[].order", status: "added", note: "List position" },
    { native: null, ours: "pages[]", status: "added", note: "No page entries in the native output" },
  ],
};

const MARKER: EngineSchema = {
  id: "marker",
  name: "Marker",
  tier: "reference",
  engineIds: [],
  format: "JSONOutput: children (Page blocks), block_type, metadata",
  summary: "Reference only: mapped from source, not run. A block tree with HTML per block and a section hierarchy.",
  sources: ["marker/renderers/json.py (JSONBlockOutput, JSONOutput)", "marker/schema/__init__.py (BlockTypes)"],
  nativeSnippet: `{
  "block_type": "Document",
  "children": [{
    "id": "/page/0/Page/0", "block_type": "Page",
    "children": [{
      "id": "/page/0/SectionHeader/1",
      "block_type": "SectionHeader",
      "html": "<h1>1 Introduction</h1>",
      "polygon": [[..],[..],[..],[..]],
      "bbox": [x0, y0, x1, y1],
      "section_hierarchy": { "1": "/page/0/SectionHeader/1" },
      "images": {}
    }]
  }],
  "metadata": { "table_of_contents": [...], "page_stats": [...] }
}`,
  oursSnippet: `{ "id": "/page/0/SectionHeader/1", "type": "heading",
  "level": 1, "text": "1 Introduction",
  "path": [...], "box": {...} }`,
  rows: [
    { native: "id", ours: "blocks[].id", status: "kept", note: "" },
    { native: "block_type (BlockTypes)", ours: "blocks[].type", status: "converted", note: "SectionHeader, Text, ListItem, Table, Picture, Caption, PageHeader, Equation, Form..." },
    { native: "html", ours: "blocks[].text", status: "converted", note: "Strip tags to plain text; tables parsed into cells" },
    { native: "bbox", ours: "blocks[].box", status: "converted", note: "Divide by the Page block's bbox; origin and units not verified from source" },
    { native: "polygon", ours: null, status: "dropped", note: "Axis-aligned box only" },
    { native: "children (Page, then blocks)", ours: "blocks[].page", status: "converted", note: "Tree flattened; page from the Page parent" },
    { native: "section_hierarchy", ours: "blocks[].path", status: "converted", note: "Block ids resolved to heading text" },
    { native: "images", ours: null, status: "dropped", note: "", gap: "figure" },
    { native: "metadata.table_of_contents, page_stats", ours: null, status: "dropped", note: "" },
    { native: null, ours: "blocks[].confidence", status: "added", note: "Not produced" },
    { native: null, ours: "blocks[].order", status: "added", note: "Tree order" },
  ],
};

const ODL: EngineSchema = {
  id: "opendataloader",
  name: "opendataloader-pdf",
  tier: "reference",
  engineIds: [],
  format: "JSON tree of kids with space-separated keys (schema.json, draft-07)",
  summary: "Reference only: mapped from source, not run. Closest to us on PDF facts: fonts, hidden text and checkbox state are all first-class.",
  sources: ["opendataloader-pdf/schema.json ($defs: baseElement, textProperties, table, tableCell, list, formField, image)"],
  nativeSnippet: `{
  "file name": "paper.pdf", "number of pages": 2,
  "author": null, "title": "...",
  "kids": [{
    "type": "heading", "id": 4, "page number": 1,
    "bounding box": [72.0, 686.1, 310.2, 701.5],
    "heading level": 1, "content": "1 Introduction",
    "font": "Inter-Bold", "font size": 14, "text color": "...",
    "hidden text": false
  }, {
    "type": "form field", "field role": "check box",
    "checked": "on", "content": "..."
  }]
}`,
  oursSnippet: `{ "id": "4", "type": "heading", "level": 1, "page": 1,
  "text": "1 Introduction",
  "box": { "left": 0.1176, "top": 0.1135, ... } }`,
  rows: [
    { native: "file name", ours: "source.file", status: "renamed", note: "" },
    { native: "number of pages", ours: "source.pageCount", status: "renamed", note: "" },
    { native: "author, title, creation date, modification date", ours: "facts", status: "converted", note: "Into facts.metadata" },
    { native: "kids tree", ours: "blocks[].order", status: "converted", note: "Flattened" },
    { native: "type", ours: "blocks[].type", status: "converted", note: "paragraph, heading, caption, table, list item, image, form field" },
    { native: "id (integer)", ours: "blocks[].id", status: "converted", note: "To string" },
    { native: "page number", ours: "blocks[].page", status: "renamed", note: "" },
    { native: "bounding box [left, bottom, right, top]", ours: "blocks[].box", status: "converted", note: "Bottom-left points: flip and divide by page size" },
    { native: "content", ours: "blocks[].text", status: "renamed", note: "" },
    { native: "heading level", ours: "blocks[].level", status: "renamed", note: "" },
    { native: "font, font size, text color", ours: null, status: "dropped", note: "", gap: "spans" },
    { native: "hidden text", ours: "facts", status: "converted", note: "facts.hiddenText is per region, not per element" },
    { native: "linked content id (caption)", ours: null, status: "dropped", note: "", gap: "relations" },
    { native: "rows[].cells[] row number, column number", ours: "blocks[].cells[].row", status: "renamed", note: "And col" },
    { native: "row span, column span", ours: "blocks[].cells[].rowSpan", status: "renamed", note: "And colSpan" },
    { native: "table cell kids", ours: "blocks[].cells[].text", status: "converted", note: "Joined text of the kids" },
    { native: "previous table id, next table id", ours: null, status: "dropped", note: "Cross-page continuation", gap: "regions" },
    { native: "list items, numbering style", ours: null, status: "dropped", note: "", gap: "relations" },
    { native: "image source, data, format", ours: null, status: "dropped", note: "", gap: "figure" },
    { native: "field role (check box, radio button)", ours: "blocks[].type", status: "converted", note: "checkbox" },
    { native: "checked (on, off, neutral)", ours: null, status: "dropped", note: "", gap: "checkbox" },
    { native: null, ours: "blocks[].confidence", status: "added", note: "Not produced" },
  ],
};

export const ENGINE_SCHEMAS: EngineSchema[] = [DOCLING, VISION, HERON, PP_PLUS, PP_V2, SLANET, RAPIDOCR, FFDETR, FAST, UNSTRUCTURED, MARKER, ODL];

export interface CombinedSource {
  part: string;
  ours: string;
  from: string;
  when: string;
}

// What auto (engine/app/modes/auto.py) takes from which engine.
export const COMBINED: CombinedSource[] = [
  { part: "Pages, text layer, facts, fields", ours: "pages[], facts, fields", from: "fast", when: "Always; free" },
  { part: "Blocks on simple pages", ours: "blocks[]", from: "fast", when: "One column and fast confidence 0.6 or more" },
  { part: "Blocks on complex pages", ours: "blocks[]", from: "layout-heron + order-xycut", when: "Two or more columns, or low fast confidence" },
  { part: "Table cells", ours: "blocks[].cells[]", from: "table-slanet", when: "Page looks like a table, on regions from fast or heron" },
  { part: "Scanned pages", ours: "blocks[]", from: "ocr-rapid + layout-heron", when: "Page check says likely scan" },
  { part: "Fields on flat forms", ours: "blocks[] (form_field)", from: "forms-ffdetr", when: "Looks like a form with no AcroForm widgets" },
  { part: "Real form fields", ours: "facts.formFields", from: "fast", when: "AcroForm present: read, never guessed" },
  { part: "Hard pages", ours: "blocks[]", from: "vision", when: "Only when vision is enabled and the page is still under 0.6" },
  { part: "Why and how long", ours: "pages[].route, pages[].ms, run.compare.routes", from: "auto", when: "Every page" },
];

export interface Gap {
  id: GapId;
  title: string;
  found: string;
  proposal: string;
}

// From bakeoff RESULTS.md section 7; each proposal is optional and additive for v1.1.
export const GAPS: Gap[] = [
  { id: "regions", title: "One box per block", found: "Docling items carry several prov boxes, even across pages; tables continue on the next page.", proposal: `"regions": [{ "page": 2, "box": {...}, "charspan": [0, 120] }]` },
  { id: "relations", title: "No relations", found: "Caption to figure, footnote to table, list nesting and key-value pairs all flatten away.", proposal: `"parentId": "b12", "refs": [{ "kind": "caption_of", "id": "b9" }]` },
  { id: "checkbox", title: "No checkbox value", found: "Docling, Unstructured and opendataloader all know checked vs unchecked; we keep only the type.", proposal: `"checked": true | false | null` },
  { id: "headerKind", title: "One header flag per cell", found: "Column header, row header and row section collapse into one boolean.", proposal: `"headerKind": "column" | "row" | "section"` },
  { id: "pageScores", title: "One confidence per page", found: "Docling scores parse, layout, table and OCR separately; we keep the mean.", proposal: `"scores": { "parse": 0.97, "layout": 0.91, "table": 0.88, "ocr": null }` },
  { id: "spans", title: "No spans or fonts", found: "No line, word or char level and no font, size or style. Our own text layer has them.", proposal: `"spans": [{ "text": "...", "box": {...}, "font": "Inter", "size": 10, "bold": false }]` },
  { id: "figure", title: "No figure payload", found: "No image ref, classification or chart data for figures.", proposal: `"figure": { "image": "img/p1-3.png", "classes": [{ "label": "bar_chart", "confidence": 0.9 }] }` },
];

export function statusCounts(rows: FieldMap[]): Record<MapStatus, number> {
  const out = { kept: 0, renamed: 0, converted: 0, dropped: 0, added: 0 };
  for (const r of rows) out[r.status] += 1;
  return out;
}

export function enginesWithGap(gap: GapId): EngineSchema[] {
  return ENGINE_SCHEMAS.filter((e) => e.rows.some((r) => r.gap === gap));
}

export function schemaById(id: string | null | undefined): EngineSchema | undefined {
  return ENGINE_SCHEMAS.find((e) => e.id === id);
}
