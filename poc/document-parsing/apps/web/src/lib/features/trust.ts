import { normalizeFacts, type HiddenTextFact } from "../facts";
import type { StirlingDocument } from "../../types";

export interface EngineTrust {
  fonts: Array<{ page: number; name: string; subtype: string; toUnicode: boolean; unicode: "tounicode" | "standard" | "missing"; embedded: boolean }>;
  attachments: Array<{ name: string; size: number; kind: string; root?: string; preview?: string }>;
  signatures: Array<{ name: string; signed: boolean; filter?: string; signer?: string; when?: string }>;
  encrypted: boolean;
}

export type Level = "ok" | "warn" | "risk" | "info";

export interface TrustRow {
  label: string;
  level: Level;
  value: string;
  detail?: string[];
}

interface PageCheck {
  page: number;
  garbledRatio?: number;
  charCount?: number;
}

function pageChecks(doc: StirlingDocument): PageCheck[] {
  const fast = (doc.extra?.fast ?? {}) as { pageChecks?: PageCheck[] };
  return fast.pageChecks ?? [];
}

const isOcrLayer = (h: HiddenTextFact) => String((h as { note?: string }).note ?? "").includes("OCR");

function hiddenRow(hidden: HiddenTextFact[]): TrustRow {
  const real = hidden.filter((h) => !isOcrLayer(h));
  if (!hidden.length) return { label: "Hidden text", level: "ok", value: "none found" };
  if (!real.length) return { label: "Hidden text", level: "info", value: "an OCR text layer over a scan (expected)" };
  const by = real.reduce<Record<string, number>>((m, h) => ((m[h.reason] = (m[h.reason] ?? 0) + 1), m), {});
  return { label: "Hidden text", level: "risk", value: `${real.length} run(s): ${Object.entries(by).map(([r, n]) => `${n} ${r}`).join(", ")}`, detail: real.map((h) => `${h.reason}: ${h.text}`) };
}

function textRow(doc: StirlingDocument, eng: EngineTrust | null): TrustRow {
  const checks = pageChecks(doc);
  const worst = Math.max(0, ...checks.map((c) => c.garbledRatio ?? 0));
  const empty = checks.filter((c) => (c.charCount ?? 0) === 0).map((c) => c.page);
  const missing = eng?.fonts.filter((f) => f.unicode === "missing") ?? [];
  const detail = [`garbled ratio, worst page: ${Math.round(worst * 100)}%`, ...(empty.length ? [`no text layer on page(s) ${empty.join(", ")}`] : [])];
  if (eng) detail.push(`fonts: ${eng.fonts.length}; ToUnicode map ${eng.fonts.filter((f) => f.unicode === "tounicode").length}, standard encoding ${eng.fonts.filter((f) => f.unicode === "standard").length}, no Unicode source ${missing.length}`);
  const level: Level = worst > 0.2 || missing.length ? "risk" : empty.length ? "warn" : "ok";
  const value = level === "ok" ? "extractable" : missing.length ? `${missing.length} font(s) without a Unicode source` : worst > 0.2 ? "garbled" : "image only on some pages";
  return { label: "Text layer", level, value, detail };
}

function signatureRow(doc: StirlingDocument, eng: EngineTrust | null): TrustRow {
  const fields = eng?.signatures ?? normalizeFacts(doc.facts).signatures.fields.map((f) => ({ name: f.name, signed: !!f.signed }));
  if (!fields.length) return { label: "Signatures", level: "info", value: "no signature fields" };
  const signed = fields.filter((f) => f.signed);
  const detail = fields.map((f) => `${f.name}: ${f.signed ? "signed" : "empty field, not signed"}`);
  return { label: "Signatures", level: signed.length ? "ok" : "warn", value: signed.length ? `${signed.length} signed` : `${fields.length} field(s), none signed`, detail };
}

function attachmentRow(doc: StirlingDocument, eng: EngineTrust | null): TrustRow {
  const list: EngineTrust["attachments"] = eng?.attachments ?? normalizeFacts(doc.facts).attachments.map((a) => ({ name: a.name, size: a.size ?? 0, kind: "unknown" }));
  if (!list.length) return { label: "Attachments", level: "ok", value: "none" };
  return { label: "Attachments", level: "warn", value: list.map((a) => `${a.name}${a.root ? ` (${a.root})` : ""}`).join(", "), detail: ["attachments are not part of the visible page: check them before trusting the PDF"] };
}

export function trustRows(doc: StirlingDocument, eng: EngineTrust | null): TrustRow[] {
  return [hiddenRow(normalizeFacts(doc.facts).hiddenText), textRow(doc, eng), signatureRow(doc, eng), attachmentRow(doc, eng)];
}

// Amounts in an embedded XML invoice, checked against the visible text.
export function xmlAmounts(xml: string, visible: string): Array<{ tag: string; value: string; visible: boolean }> {
  const flat = visible.replace(/,/g, "");
  return [...xml.matchAll(/<(?:\w+:)?(\w*(?:Amount|Total)\w*)[^>]*>([\d.]+)</g)].map((m) => {
    const n = Number(m[2]);
    return { tag: m[1], value: m[2], visible: flat.includes(n.toFixed(2)) };
  });
}
