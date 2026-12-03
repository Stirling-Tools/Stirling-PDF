import type {
  HardwareCertificateInfo,
  HardwareKeyDevice,
} from "@editor/services/hardwareSigningService";

export type HardwareSource = "WINDOWS_STORE" | "MACOS_KEYCHAIN" | "PKCS11";

/**
 * A digital ID the user has signed with, enough to draw its card before the device answers
 * and to find it again. Never holds a PIN: only public certificate facts and where to look.
 */
export interface RecentSigner {
  source: HardwareSource;
  alias: string;
  sha256?: string;
  name: string;
  issuer: string;
  notBefore?: string;
  notAfter: string;
  onToken?: boolean | null;
  device?: HardwareKeyDevice;
  pkcs11LibraryPath?: string;
  pkcs11Slot?: number;
  lastUsed: number;
}

export type SignMode = "MANUAL" | "AUTO" | "DEVICE";

const SIGNERS_KEY = "stirling.certSign.recentSigners";
const LAST_SOURCE_KEY = "stirling.certSign.lastSource";
const DRIVERS_KEY = "stirling.certSign.driverPaths";
const MAX_RECENT = 5;
const MAX_DRIVERS = 5;

const HARDWARE_SOURCES: readonly string[] = [
  "WINDOWS_STORE",
  "MACOS_KEYCHAIN",
  "PKCS11",
];

const isRecentSigner = (value: unknown): value is RecentSigner =>
  typeof value === "object" &&
  value !== null &&
  "source" in value &&
  typeof value.source === "string" &&
  HARDWARE_SOURCES.includes(value.source) &&
  "alias" in value &&
  typeof value.alias === "string" &&
  "name" in value &&
  typeof value.name === "string" &&
  "lastUsed" in value &&
  typeof value.lastUsed === "number";

/** Same certificate: the fingerprint when both sides have one, otherwise source and alias. */
export const isSameSigner = (
  signer: Pick<RecentSigner, "source" | "alias" | "sha256">,
  cert: Pick<HardwareCertificateInfo, "source" | "alias" | "sha256">,
): boolean =>
  signer.sha256 && cert.sha256
    ? signer.sha256 === cert.sha256
    : signer.source === cert.source && signer.alias === cert.alias;

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Remembering is a convenience; a private window simply forgets.
  }
}

/** Most recent first. Storage that is blocked or holds junk reads as no history. */
export function loadRecentSigners(): RecentSigner[] {
  const value = readJson(SIGNERS_KEY);
  if (!Array.isArray(value)) return [];
  return value.filter(isRecentSigner).sort((a, b) => b.lastUsed - a.lastUsed);
}

interface Pkcs11Location {
  pkcs11LibraryPath?: string;
  pkcs11Slot?: number;
}

/** Null for the server's certificate, which is not the user's to remember. */
export function signerFromCert(
  cert: HardwareCertificateInfo,
  name: string,
  where: Pkcs11Location,
  now = Date.now(),
): RecentSigner | null {
  if (cert.source === "SERVER") return null;
  return {
    source: cert.source,
    alias: cert.alias,
    sha256: cert.sha256,
    name,
    issuer: cert.issuerCommonName,
    notBefore: cert.notBefore,
    notAfter: cert.notAfter,
    onToken: cert.onToken,
    device: cert.device,
    ...(cert.source === "PKCS11"
      ? {
          pkcs11LibraryPath: where.pkcs11LibraryPath,
          pkcs11Slot: where.pkcs11Slot,
        }
      : {}),
    lastUsed: now,
  };
}

/** Called after a successful signature only, so an ID that never signed is never offered back. */
export function rememberSigner(signer: RecentSigner) {
  const others = loadRecentSigners().filter((s) => !isSameSigner(s, signer));
  writeJson(SIGNERS_KEY, [signer, ...others].slice(0, MAX_RECENT));
}

export function forgetSigner(
  signer: Pick<HardwareCertificateInfo, "source" | "alias" | "sha256">,
) {
  writeJson(
    SIGNERS_KEY,
    loadRecentSigners().filter((s) => !isSameSigner(s, signer)),
  );
}

/** Forgets every remembered ID, the last source and located card software. */
export function forgetSigningHistory() {
  for (const key of [SIGNERS_KEY, LAST_SOURCE_KEY, DRIVERS_KEY]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Blocked storage holds no history to forget.
    }
  }
}

export function loadLastSignMode(): SignMode | null {
  try {
    const value = localStorage.getItem(LAST_SOURCE_KEY);
    return value === "MANUAL" || value === "AUTO" || value === "DEVICE"
      ? value
      : null;
  } catch {
    return null;
  }
}

export function rememberSignMode(mode: SignMode) {
  try {
    localStorage.setItem(LAST_SOURCE_KEY, mode);
  } catch {
    // As above: forgetting the source only costs one click next time.
  }
}

/** Card software the user located by hand, newest first. */
export function loadDriverPaths(): string[] {
  const value = readJson(DRIVERS_KEY);
  return Array.isArray(value)
    ? value.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];
}

export function rememberDriverPath(path: string) {
  const others = loadDriverPaths().filter((p) => p !== path);
  writeJson(DRIVERS_KEY, [path, ...others].slice(0, MAX_DRIVERS));
}
