import type { Box, ExtractedField, StirlingDocument } from "../../types";
import { fromFormFields, fromLabels, fromTableColumns, fromTableRows, fromType } from "./sources";
import { norm, parseNumber, words } from "./text";

export interface SchemaProp {
  type?: string;
  format?: string;
  description?: string;
  "x-aliases"?: string[];
  items?: { type?: string; properties?: Record<string, SchemaProp> };
}

export interface ExtractSchema {
  title?: string;
  type?: string;
  properties: Record<string, SchemaProp>;
}

export interface Evidence {
  block: string;
  page: number;
  box?: Box;
  cell?: { row: number; col: number };
}

export interface Candidate {
  raw: unknown;
  confidence: number;
  method: string;
  evidence: Evidence[];
  alternatives?: number;
}

export interface Extracted {
  name: string;
  value: unknown;
  confidence: number;
  method: string;
  evidence: Evidence[];
  note?: string;
}

export function aliasesOf(name: string, prop: SchemaProp): string[] {
  // Typed aliases first: they are more specific than the bare property name.
  return [...new Set([...(prop["x-aliases"] ?? []), words(name).join(" ")].map((a) => a.toLowerCase()))];
}

function coerce(raw: unknown, prop: SchemaProp): unknown {
  if (prop.type === "boolean") return raw === true || /^(true|yes|on|\/yes|\/on)$/i.test(String(raw));
  if (typeof raw !== "string") return raw;
  if (prop.type === "number" || prop.type === "integer") return parseNumber(raw) ?? raw;
  return raw;
}

function coerceItems(raw: unknown, prop: SchemaProp): unknown {
  const props = prop.items?.properties ?? {};
  return Array.isArray(raw) ? raw.map((r) => Object.fromEntries(Object.entries(r as object).map(([k, v]) => [k, coerce(v, props[k] ?? {})]))) : raw;
}

// Best candidate wins; a second source agreeing raises confidence, a close disagreement lowers it.
export function pick(name: string, prop: SchemaProp, cands: Candidate[]): Extracted | null {
  if (!cands.length) return null;
  const valued = cands.map((c) => ({ ...c, value: prop.type === "array" ? coerceItems(c.raw, prop) : coerce(c.raw, prop) }));
  valued.sort((a, b) => b.confidence - a.confidence);
  const best = valued[0];
  const key = (v: unknown) => norm(JSON.stringify(v));
  const where = (c: Candidate) => c.evidence.map((e) => e.block).join();
  const agree = valued.filter((c) => c !== best && key(c.value) === key(best.value) && where(c) !== where(best));
  const rival = valued.find((c) => key(c.value) !== key(best.value) && best.confidence - c.confidence < 0.1);
  let confidence = best.confidence + (agree.length ? 0.08 : 0) - (rival ? 0.15 : 0);
  confidence = Math.round(Math.max(0, Math.min(0.99, confidence)) * 100) / 100;
  const notes = [agree.length && `${agree.length} more source(s) agree`, rival && `rival value ${JSON.stringify(rival.value)} from ${rival.method}`, best.alternatives && `${best.alternatives} other cell(s) in the row`];
  const note = notes.filter(Boolean).join("; ") || undefined;
  return { name, value: best.value, confidence, method: best.method, evidence: best.evidence, note };
}

export function extract(doc: StirlingDocument, schema: ExtractSchema): Array<Extracted | { name: string; value: null; confidence: 0; method: "not found"; evidence: [] }> {
  return Object.entries(schema.properties ?? {}).map(([name, prop]) => {
    const aliases = aliasesOf(name, prop);
    const cands =
      prop.type === "array"
        ? fromTableColumns(doc, prop.items?.properties ?? {}, aliasesOf)
        : [...fromFormFields(doc, aliases), ...fromLabels(doc, prop, aliases), ...((prop.type === "number" || prop.type === "integer") && prop.format !== "year" ? fromTableRows(doc, aliases) : []), ...fromType(doc, prop)];
    return pick(name, prop, cands) ?? { name, value: null, confidence: 0, method: "not found", evidence: [] };
  });
}

// Spec-shaped fields: {value, confidence, citations:[{block, cell?, page}]}.
export function toSpecFields(results: Extracted[]): Record<string, ExtractedField> {
  const out: Record<string, ExtractedField> = {};
  for (const r of results) {
    if (r.value === null) continue;
    out[r.name] = { value: r.value, confidence: r.confidence, citations: r.evidence.map((e) => ({ block: e.block, page: e.page, ...(e.cell ? { cell: e.cell } : {}) })) };
  }
  return out;
}
