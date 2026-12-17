import { normalizeFacts } from "../facts";
import type { Box, StirlingDocument } from "../../types";
import { words } from "./text";

export type RedactKind = "email" | "amount" | "name";

export interface Target {
  kind: RedactKind;
  text: string;
  page: number;
  block: string;
  box?: Box;
}

export const KIND_LABEL: Record<RedactKind, string> = { email: "Emails", amount: "Amounts", name: "People's names" };

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const AMOUNT = /(?:(?:GBP|EUR|USD|CHF)\s?|[£€$])?\d{1,3}(?:,\d{3})*\.\d{2}\b/g;
const PERSON_KEYS = new Set(["to", "from", "contact", "signed", "dear", "signer"]);
const PERSON = /^(?:(?:Mr|Mrs|Ms|Dr)\.? )?[A-Z][a-z]+(?:[ -][A-Z][a-z'-]+){1,2}$/;

// Names come from labelled values only (To:, From:, contact fields): a name guesser would over-redact.
function names(doc: StirlingDocument): Target[] {
  const out: Target[] = [];
  for (const f of normalizeFacts(doc.facts).formFields) {
    const v = String(f.value ?? "").trim();
    if (words(f.name).some((w) => PERSON_KEYS.has(w) || w === "name") && !words(f.name).includes("company") && PERSON.test(v)) {
      const blk = doc.blocks.find((b) => b.text.startsWith(`${f.name}:`));
      out.push({ kind: "name", text: v, page: f.page, block: blk?.id ?? "", box: f.box ?? blk?.box });
    }
  }
  for (const b of doc.blocks) {
    for (const m of b.text.matchAll(/\b(To|From|Dear|Signed by)\s*:?\s+([A-Z][^,:\n]{2,40}?)(?=,|$|\s+[A-Z][a-z]+:)/g)) {
      const v = m[2].trim();
      if (PERSON.test(v)) out.push({ kind: "name", text: v, page: b.page, block: b.id, box: b.box });
    }
  }
  return out;
}

// Spans to redact, found in the spec text; the engine turns each into exact character boxes.
export function findTargets(doc: StirlingDocument, kinds: RedactKind[]): Target[] {
  const out: Target[] = [];
  for (const b of doc.blocks) {
    const texts = b.cells?.length ? b.cells.map((c) => ({ t: c.text, box: c.box ?? b.box })) : [{ t: b.text, box: b.box }];
    for (const { t, box } of texts) {
      if (kinds.includes("email")) for (const m of t.matchAll(EMAIL)) out.push({ kind: "email", text: m[0], page: b.page, block: b.id, box });
      if (kinds.includes("amount")) for (const m of t.matchAll(AMOUNT)) out.push({ kind: "amount", text: m[0], page: b.page, block: b.id, box });
    }
  }
  if (kinds.includes("name")) out.push(...names(doc));
  const seen = new Set<string>();
  return out.filter((t) => !seen.has(`${t.page}|${t.text}`) && seen.add(`${t.page}|${t.text}`));
}
