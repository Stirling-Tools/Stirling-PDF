import { useSyncExternalStore } from "react";
import type { PadesLevel } from "@editor/hooks/tools/certSign/useCertSignParameters";

export const SIGNATURE_LEVEL_HEADER = "x-stirling-signature-level";

const PADES_LEVELS: readonly PadesLevel[] = ["B-B", "B-T", "B-LT", "B-LTA"];

export interface SignatureLevelResult {
  fileName: string;
  level: PadesLevel;
}

let results: SignatureLevelResult[] = [];
const listeners = new Set<() => void>();

function publish(next: SignatureLevelResult[]) {
  results = next;
  listeners.forEach((listener) => listener());
}

export function parseSignatureLevel(value: unknown): PadesLevel | null {
  return typeof value === "string" &&
    (PADES_LEVELS as readonly string[]).includes(value)
    ? (value as PadesLevel)
    : null;
}

/** Records the level the server reached for one signed file, read from the response header. */
export function recordSignatureLevel(
  fileName: string,
  headers: Record<string, unknown> | undefined,
) {
  const level = parseSignatureLevel(headers?.[SIGNATURE_LEVEL_HEADER]);
  if (level) {
    publish([
      ...results.filter((result) => result.fileName !== fileName),
      { fileName, level },
    ]);
  }
}

export function currentSignatureLevels(): SignatureLevelResult[] {
  return results;
}

export function clearSignatureLevels() {
  if (results.length > 0) publish([]);
}

/** Levels reached by the signing run on screen, one per signed file. */
export function useSignatureLevelResults(): SignatureLevelResult[] {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, currentSignatureLevels);
}
