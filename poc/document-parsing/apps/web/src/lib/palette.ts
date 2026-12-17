import type { Block, BlockType, ColorBy } from "../types";

// Paul Tol colour-blind-safe schemes; chips always carry the type name as text too.
export const TYPE_COLORS: Record<BlockType, string> = {
  title: "#332288",
  heading: "#4477AA",
  paragraph: "#88CCEE",
  list_item: "#44AA99",
  table: "#117733",
  figure: "#999933",
  caption: "#DDCC77",
  page_header: "#9E9E9E",
  page_footer: "#7A7A7A",
  page_number: "#5E5E5E",
  footnote: "#AA4499",
  formula: "#882255",
  code: "#CC6677",
  key_value: "#EE7733",
  signature: "#CC3311",
  checkbox: "#EE3377",
  form_field: "#009988",
  other: "#BBBBBB",
};

export const ENGINE_COLORS: Record<string, string> = {
  fast: "#4477AA",
  "layout-heron": "#EE6677",
  "layout-pp": "#AA3377",
  "order-xycut": "#66CCEE",
  "order-pp": "#0077BB",
  "table-slanet": "#228833",
  "ocr-rapid": "#CCBB44",
  "forms-ffdetr": "#009988",
  vision: "#EE7733",
  docling: "#8C6D31",
};

export const CONFIDENCE_BANDS = [
  { id: "high", label: "High (0.85+)", color: "#0077BB", min: 0.85 },
  { id: "medium", label: "Medium (0.6 to 0.85)", color: "#DDAA33", min: 0.6 },
  { id: "low", label: "Low (under 0.6)", color: "#CC3311", min: 0 },
  { id: "none", label: "No score", color: "#9E9E9E", min: -1 },
] as const;

const FALLBACK = "#777777";

export function engineColor(engine?: string): string {
  if (!engine) return FALLBACK;
  return ENGINE_COLORS[engine] ?? ENGINE_COLORS[engine.split("-")[0]] ?? hashColor(engine);
}

export function confidenceBand(conf?: number | null): (typeof CONFIDENCE_BANDS)[number] {
  if (conf === null || conf === undefined || Number.isNaN(conf)) return CONFIDENCE_BANDS[3];
  return CONFIDENCE_BANDS.find((b) => b.id !== "none" && conf >= b.min) ?? CONFIDENCE_BANDS[2];
}

export function blockColor(block: Block, by: ColorBy): string {
  if (by === "engine") return engineColor(block.engine);
  if (by === "confidence") return confidenceBand(block.confidence).color;
  return TYPE_COLORS[block.type] ?? FALLBACK;
}

// Stable colour for engine ids we have not seen before.
function hashColor(s: string): string {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 45%)`;
}

export function typeLabel(type: string): string {
  return type.replace(/_/g, " ");
}

// Dark text on light swatches keeps chip labels readable.
export function inkOn(color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return "#ffffff";
  const n = Number.parseInt(m[1], 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#1d2433" : "#ffffff";
}
