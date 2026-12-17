import type { Box } from "../types";

export interface OutlineItem {
  title: string;
  level: number;
  page: number | null;
}

export interface FormFieldFact {
  name: string;
  type: string;
  value: unknown;
  page: number;
  box?: Box;
}

export interface LinkFact {
  page: number;
  subtype: string;
  box?: Box;
  url?: string;
  dest?: unknown;
  contents?: string;
}

export interface HiddenTextFact {
  page: number;
  reason: string;
  text: string;
  box?: Box;
}

export interface SignatureFact {
  name: string;
  page: number;
  signed: boolean;
}

export interface NormalFacts {
  metadata: Record<string, unknown>;
  outline: OutlineItem[];
  pageLabels: string[] | null;
  formFields: FormFieldFact[];
  attachments: Array<{ name: string; size: number | null; description?: string }>;
  links: LinkFact[];
  annotations: LinkFact[];
  signatures: { present: boolean; fields: SignatureFact[] };
  hiddenText: HiddenTextFact[];
  tagged: boolean | null;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function signatures(v: unknown): NormalFacts["signatures"] {
  if (Array.isArray(v)) return { present: v.length > 0, fields: v as SignatureFact[] };
  const s = obj(v);
  const fields = arr<SignatureFact>(s.fields);
  return { present: Boolean(s.present ?? fields.length > 0), fields };
}

// Tolerates missing or partial facts from any engine.
export function normalizeFacts(raw: unknown): NormalFacts {
  const f = obj(raw);
  return {
    metadata: obj(f.metadata ?? f.info),
    outline: arr<OutlineItem>(f.outline ?? f.bookmarks),
    pageLabels: Array.isArray(f.pageLabels) ? (f.pageLabels as string[]) : null,
    formFields: arr<FormFieldFact>(f.formFields ?? f.acroForm),
    attachments: arr(f.attachments),
    links: arr<LinkFact>(f.links),
    annotations: arr<LinkFact>(f.annotations),
    signatures: signatures(f.signatures),
    hiddenText: arr<HiddenTextFact>(f.hiddenText),
    tagged: typeof f.tagged === "boolean" ? f.tagged : null,
  };
}

export function hasFacts(raw: unknown): boolean {
  return Object.keys(obj(raw)).length > 0;
}

export function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(empty)";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map(formatValue).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "unknown size";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
