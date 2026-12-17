import type { Box } from "../../types";

const STOP = new Set(["the", "a", "an", "of", "and", "or", "to", "in", "on", "for", "is", "are", "was", "with", "by", "at", "be", "this", "that", "it", "as", "what", "which", "who", "how", "does", "do", "did", "can", "we", "you", "i", "be", "has", "have"]);

// Lower-case words; camelCase and snake_case split so schema names read like labels.
export function words(s: string): string[] {
  return s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Crude suffix stripping so "approved" meets "approve" and "released" meets "release".
export function stem(w: string): string {
  let s = w;
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  return s.length > 3 && s.endsWith("e") ? s.slice(0, -1) : s;
}

export const terms = (s: string): string[] => words(s).filter((w) => !STOP.has(w)).map(stem);

// How well a label carries an alias: every alias word present, with a bonus for no extra words.
export function labelScore(alias: string, label: string): number {
  const a = words(alias);
  const l = new Set(words(label));
  if (!a.length || !l.size) return 0;
  const hit = a.filter((w) => l.has(w)).length;
  const containment = hit / a.length;
  const jaccard = hit / new Set([...a, ...l]).size;
  return containment === 1 ? 0.7 + 0.3 * jaccard : containment * 0.5;
}

// "1,301.3" -> 1301.3, "(401.2)" -> -401.2, "EUR 5,082.00" -> 5082; null when not a number.
export function parseNumber(s: string): number | null {
  const m = s.replace(/\s/g, "").match(/^(?:[A-Z]{3})?[£€$]?(\()?(-?[\d,]*\.?\d+)\)?$/);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ""));
  return Number.isFinite(n) ? (m[1] ? -n : n) : null;
}

export const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

export function unionBoxes(boxes: Array<Box | undefined>): Box | undefined {
  const bs = boxes.filter((b): b is Box => !!b);
  if (!bs.length) return undefined;
  const left = Math.min(...bs.map((b) => b.left));
  const top = Math.min(...bs.map((b) => b.top));
  const right = Math.max(...bs.map((b) => b.left + b.width));
  const bottom = Math.max(...bs.map((b) => b.top + b.height));
  return { left, top, width: right - left, height: bottom - top };
}

// Share of a's area that lies inside b.
export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? (w * h) / Math.max(1e-9, a.width * a.height) : 0;
}

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
