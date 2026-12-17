import { normalizeFacts, type HiddenTextFact } from "../facts";
import type { Block, StirlingDocument } from "../../types";
import { norm, overlap } from "./text";

export interface Excluded {
  block: Block;
  reasons: string[];
  hidden: HiddenTextFact[];
}

// A block is tainted when a hidden-text box overlaps it, or it repeats a hidden snippet (off-page text has no box).
function taint(b: Block, facts: HiddenTextFact[]): HiddenTextFact[] {
  return facts.filter((f) => {
    if (f.page !== b.page) return false;
    if (f.box && b.box && (overlap(f.box, b.box) > 0.3 || overlap(b.box, f.box) > 0.3)) return true;
    const snippet = norm(f.text).slice(0, 40);
    return snippet.length >= 12 && norm(b.text).replace(/\s/g, "").includes(snippet.replace(/\s/g, ""));
  });
}

// OCR layers over a full-page image are invisible by design, so they never taint a block.
export function guardHidden(doc: StirlingDocument): { safe: StirlingDocument; excluded: Excluded[] } {
  const facts = normalizeFacts(doc.facts).hiddenText.filter((f) => !String((f as { note?: string }).note ?? "").includes("OCR"));
  const excluded: Excluded[] = [];
  const blocks = doc.blocks.filter((b) => {
    const hidden = taint(b, facts);
    if (!hidden.length) return true;
    excluded.push({ block: b, hidden, reasons: [...new Set(hidden.map((h) => h.reason))] });
    return false;
  });
  return { safe: { ...doc, blocks }, excluded };
}
