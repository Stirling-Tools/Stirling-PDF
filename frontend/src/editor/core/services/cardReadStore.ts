import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

/**
 * The IDs a PIN read off each card software's key, kept in memory for the app session so they
 * stay listed when the tool is closed and reopened. Public certificate data only: the PIN that
 * read them is never kept, and nothing here reaches storage.
 */
const reads = new Map<string, HardwareCertificateInfo[]>();

export const loadCardReads = (): Record<string, HardwareCertificateInfo[]> =>
  Object.fromEntries(reads);

export function rememberCardRead(
  libraryPath: string,
  certs: HardwareCertificateInfo[],
) {
  reads.set(libraryPath, certs);
}

export function forgetCardReads() {
  reads.clear();
}
