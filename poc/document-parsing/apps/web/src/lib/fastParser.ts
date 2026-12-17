// The one seam to the fast parser package.
import { chunk, configurePdfJs, parsePdf as parse, toMarkdown as markdown, type Chunk, type ChunkOptions } from "@stirling-poc/fast-parser";
import type { StirlingDocument } from "../types";

export type { Chunk };

type PackageDoc = Parameters<typeof markdown>[0];

export function configureFastParser(workerSrc: string): void {
  configurePdfJs({ workerSrc });
}

export function parsePdf(data: Uint8Array, onPage?: (page: number, total: number) => void): Promise<StirlingDocument> {
  return parse(data, { onPage }) as unknown as Promise<StirlingDocument>;
}

// Results from other engines share the spec, so the package helpers apply to them too.
export function toMarkdown(doc: StirlingDocument): string {
  return markdown(doc as unknown as PackageDoc);
}

export function chunkDocument(doc: StirlingDocument, opts?: ChunkOptions): Chunk[] {
  return chunk(doc as unknown as PackageDoc, opts);
}
