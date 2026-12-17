import type { LayoutModel, ModeId, RunSettings } from "../types";

export interface ModeInfo {
  id: ModeId;
  label: string;
  kind: "solo" | "combined" | "baseline";
  summary: string;
  usesLayoutModel?: boolean;
  browser?: boolean;
}

// One line per mode, taken from the CONTRACT mode table.
export const MODES: ModeInfo[] = [
  { id: "fast", label: "Fast rules", kind: "solo", summary: "Our TS rules on the PDF text layer. No models.", browser: true },
  { id: "layout", label: "Layout model", kind: "solo", summary: "Layout model boxes and labels only, text from the PDF.", usesLayoutModel: true },
  { id: "order", label: "Reading order", kind: "solo", summary: "XY-cut rules vs the PP order model, both returned." },
  { id: "tables", label: "Tables", kind: "solo", summary: "SLANet cell grid on table regions." },
  { id: "ocr", label: "OCR", kind: "solo", summary: "RapidOCR on the rendered page. Works on scans." },
  { id: "forms", label: "Forms", kind: "solo", summary: "FFDetr field detector plus the real AcroForm fields." },
  { id: "vision", label: "Vision model", kind: "solo", summary: "Page image to a vision LLM, text matched back for boxes." },
  { id: "docling", label: "Docling", kind: "baseline", summary: "Third-party Docling pipeline, mapped into our spec." },
  { id: "auto", label: "Auto (combined)", kind: "combined", summary: "Fast tier first, models only where a page needs them." },
];

export const LAYOUT_MODELS: Array<{ id: LayoutModel; label: string }> = [
  { id: "heron", label: "Heron" },
  { id: "pp", label: "PP-DocLayout" },
];

export function modeInfo(id: string): ModeInfo {
  return MODES.find((m) => m.id === id) ?? MODES[0];
}

export function kindLabel(kind: ModeInfo["kind"]): string {
  return kind === "combined" ? "COMBINED" : kind === "baseline" ? "BASELINE" : "SOLO";
}

export function runsInBrowser(s: RunSettings): boolean {
  return s.mode === "fast" && s.runtime === "browser";
}

export function describeRun(s: RunSettings): string {
  const m = modeInfo(s.mode);
  if (m.id === "fast") return `${m.label} in the ${s.runtime}`;
  if (m.usesLayoutModel) return `${m.label} (${s.layoutModel})`;
  return m.label;
}
