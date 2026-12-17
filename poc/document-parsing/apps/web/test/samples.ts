import { readFileSync } from "node:fs";
import { parsePdf } from "@stirling-poc/fast-parser";
import type { StirlingDocument } from "../src/types";

const cache = new Map<string, Promise<StirlingDocument>>();

// Real fast-parser output for a sample PDF, so feature tests run on what the app sees.
export function sampleDoc(id: string): Promise<StirlingDocument> {
  let p = cache.get(id);
  if (!p) {
    const bytes = new Uint8Array(readFileSync(new URL(`../../../samples/pdfs/${id}.pdf`, import.meta.url)));
    p = parsePdf(bytes) as unknown as Promise<StirlingDocument>;
    cache.set(id, p);
  }
  return p;
}
