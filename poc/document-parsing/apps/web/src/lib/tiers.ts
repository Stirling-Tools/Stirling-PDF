import type { ModeId } from "../types";

export type TierId = "rules" | "lite" | "fat" | "combined";

export interface Tier {
  id: TierId;
  label: string;
  weight: string;
  explainer: string;
}

export const TIERS: Tier[] = [
  { id: "rules", label: "Rules", weight: "CPU, no model", explainer: "Our TypeScript rules on the PDF itself. Runs in the browser, the desktop app, even a Raspberry Pi." },
  { id: "lite", label: "Lite", weight: "ONNX on CPU, tens to hundreds of MB", explainer: "One small ONNX model per job on onnxruntime. A laptop CPU is enough, no GPU." },
  { id: "fat", label: "Fat", weight: "torch or VLM runtimes, GB images", explainer: "Full third-party pipelines or vision LLMs. Gigabytes of weights; a GPU helps a lot." },
  { id: "combined", label: "Combined", weight: "our pipeline", explainer: "Rules by default, Lite per page only where a page needs it, Fat only when enabled." },
];

export interface ModelRef {
  id: string; // engine/models.json id
  label: string;
  sizeMb: number | null; // null: lives in the docling sidecar, size not recorded
}

export interface Timing {
  msPerPage: string;
  where: string;
}

export interface ModeWeight {
  tier: TierId;
  runtime: string;
  models: ModelRef[];
  oneOf?: boolean; // the layout picker runs one of the listed models
  upTo?: boolean; // loaded per page only when needed
  licence: string;
  timing: Timing | null;
}

// Sizes and licences copied from engine/models.json (a test keeps them in sync).
const M = {
  heron: { id: "heron", label: "docling-layout-heron ONNX", sizeMb: 171.2 },
  ppPlus: { id: "pp-doclayout-plus-l", label: "PP-DocLayout_plus-L", sizeMb: 129.7 },
  ppV2: { id: "pp-doclayout-v2", label: "PP-DocLayoutV2", sizeMb: 214.0 },
  slanet: { id: "slanet-plus", label: "SLANet_plus", sizeMb: 7.8 },
  ffdetr: { id: "ffdetr-int8", label: "FFDetr int8", sizeMb: 37.1 },
  ocrDet: { id: "rapidocr-det-ppocrv6-small", label: "PP-OCRv6 det small", sizeMb: 9.9 },
  ocrCls: { id: "rapidocr-cls-mobile-v2", label: "PP-OCR v2 direction cls", sizeMb: 0.6 },
  ocrRec: { id: "rapidocr-rec-ppocrv6-small", label: "PP-OCRv6 rec small", sizeMb: 21.2 },
  dlLayout: { id: "docling-layout-heron", label: "heron (torch)", sizeMb: 171.7 },
  dlTable: { id: "docling-tableformer-v2", label: "TableFormerV2", sizeMb: 209.7 },
  dlForm: { id: "docling-form-field-classifier", label: "form-field classifier", sizeMb: 0.6 },
  dlOcr: { id: "docling-rapidocr", label: "RapidOCR", sizeMb: 31.7 },
  granite: { id: "granite-docling-258M", label: "granite-docling-258M", sizeMb: 515.1 },
} satisfies Record<string, ModelRef>;

const SWEEP = "engine/RESULTS.md: median of 10 samples, warm, Ryzen 7 7800X3D, ONNX Runtime CPU 4 threads";

// Timings from engine/RESULTS.md (fast: our gateway runs); null shows "not measured".
export const MODE_WEIGHTS: Record<ModeId, ModeWeight> = {
  fast: { tier: "rules", runtime: "TypeScript + pdf.js (browser or Node)", models: [], licence: "ours", timing: { msPerPage: "3-12", where: "invoice, annual-report, research-paper; gateway Node worker, warm, 2026-12-17" } },
  layout: { tier: "lite", runtime: "onnxruntime CPU", models: [M.heron, M.ppPlus], oneOf: true, licence: "Apache-2.0", timing: { msPerPage: "heron 384, PP 459", where: SWEEP } },
  order: { tier: "lite", runtime: "onnxruntime CPU", models: [M.heron, M.ppV2], licence: "Apache-2.0", timing: { msPerPage: "840", where: SWEEP } },
  tables: { tier: "lite", runtime: "onnxruntime CPU", models: [M.heron, M.slanet], licence: "Apache-2.0", timing: { msPerPage: "345", where: SWEEP } },
  ocr: { tier: "lite", runtime: "onnxruntime CPU (RapidOCR)", models: [M.ocrDet, M.ocrCls, M.ocrRec], licence: "Apache-2.0", timing: { msPerPage: "939", where: SWEEP } },
  forms: { tier: "lite", runtime: "onnxruntime CPU", models: [M.ffdetr], licence: "Apache-2.0", timing: { msPerPage: "896", where: SWEEP } },
  vision: { tier: "fat", runtime: "transformers (docling sidecar) or an OpenAI-compatible VLM", models: [M.granite], licence: "Apache-2.0 (granite); external VLM: its own", timing: { msPerPage: "13,000 (scan, GPU)", where: "engine/RESULTS.md: granite-docling on scanned-letter, warm, RTX 5070; loops on born-digital samples" } },
  docling: { tier: "fat", runtime: "torch (docling sidecar)", models: [M.dlLayout, M.dlTable, M.dlForm, M.dlOcr], licence: "MIT code, Apache-2.0 models", timing: { msPerPage: "1,190 CPU, 501 GPU", where: "engine/RESULTS.md: median of 10 samples, warm; CPU image 4 threads, CUDA image on RTX 5070" } },
  auto: { tier: "combined", runtime: "rules first, ONNX per page, Fat only when enabled", models: [M.heron, M.slanet, M.ffdetr, M.ocrDet, M.ocrCls, M.ocrRec], upTo: true, licence: "ours + Apache-2.0", timing: { msPerPage: "76 (33 to 1,529 by route)", where: "engine/RESULTS.md: median of 10 samples with the real fast tier, warm" } },
};

export function tierOf(mode: ModeId): Tier {
  const id = MODE_WEIGHTS[mode].tier;
  return TIERS.find((t) => t.id === id) ?? TIERS[0];
}

export function modelSize(w: ModeWeight): string {
  if (!w.models.length) return "no model";
  const sizes = w.models.map((m) => m.sizeMb);
  if (sizes.some((s) => s === null)) return "size not recorded";
  const nums = sizes as number[];
  if (w.oneOf) return `${Math.min(...nums).toFixed(1)} to ${Math.max(...nums).toFixed(1)} MB`;
  const total = `${nums.reduce((a, b) => a + b, 0).toFixed(1)} MB`;
  return w.upTo ? `0 to ${total}, per page` : total;
}

export function timingLabel(w: ModeWeight): string {
  return w.timing ? `${w.timing.msPerPage} ms/page` : "not measured";
}

// engine/models.json groups to tiers, for the live model list.
export const GROUP_TIER: Record<string, TierId> = {
  heron: "lite",
  ppdlplusl: "lite",
  ppdlv2: "lite",
  slanet: "lite",
  ffdetr: "lite",
  rapidocr: "lite",
  docling: "fat",
  granite: "fat",
};
