import type { PadesLevel } from "@editor/hooks/tools/certSign/useCertSignParameters";

export const SIGNATURE_LEVEL_HEADER = "x-stirling-signature-level";

const PADES_LEVELS: readonly PadesLevel[] = ["B-B", "B-T", "B-LT", "B-LTA"];

export interface SignatureLevelResult {
  fileName: string;
  level: PadesLevel;
}

// Keyed by the signed output itself, so two files with one name keep separate levels and an
// output the batch discards takes its level with it.
const levels = new WeakMap<File, PadesLevel>();

export function parseSignatureLevel(value: unknown): PadesLevel | null {
  return typeof value === "string" &&
    (PADES_LEVELS as readonly string[]).includes(value)
    ? (value as PadesLevel)
    : null;
}

/** Records the level the server reached for one signed output, read from the response header. */
export function recordSignatureLevel(
  output: File,
  headers: Record<string, unknown> | undefined,
) {
  const level = parseSignatureLevel(headers?.[SIGNATURE_LEVEL_HEADER]);
  if (level) levels.set(output, level);
}

/** Levels for the outputs a run kept, in their order; outputs with no recorded level are left out. */
export function signatureLevelsFor(
  outputs: readonly File[],
): SignatureLevelResult[] {
  return outputs.flatMap((output) => {
    const level = levels.get(output);
    return level ? [{ fileName: output.name, level }] : [];
  });
}
