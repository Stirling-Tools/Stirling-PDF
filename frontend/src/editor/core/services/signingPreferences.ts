import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

export type HardwareSource = "WINDOWS_STORE" | "MACOS_KEYCHAIN" | "PKCS11";

/**
 * The digital ID chosen to sign with: enough to draw its card and find it on the device again.
 * Lives only in memory; never holds a PIN.
 */
export interface ChosenSigner {
  source: HardwareSource;
  alias: string;
  sha256?: string;
  name: string;
  issuer: string;
  notBefore?: string;
  notAfter: string;
  onToken?: boolean | null;
  pkcs11LibraryPath?: string;
  pkcs11Slot?: number;
}

export type SignMode = "MANUAL" | "AUTO" | "DEVICE";

const LAST_SOURCE_KEY = "stirling.certSign.lastSource";
const DRIVERS_KEY = "stirling.certSign.driverPaths";
const MAX_DRIVERS = 5;

/** Same certificate: the fingerprint when both sides have one, otherwise source and alias. */
export const isSameSigner = (
  signer: Pick<ChosenSigner, "source" | "alias" | "sha256">,
  cert: Pick<HardwareCertificateInfo, "source" | "alias" | "sha256">,
): boolean =>
  signer.sha256 && cert.sha256
    ? signer.sha256 === cert.sha256
    : signer.source === cert.source && signer.alias === cert.alias;

interface Pkcs11Location {
  pkcs11LibraryPath?: string;
  pkcs11Slot?: number;
}

/** Null for the server's certificate, which is not on this device. */
export function signerFromCert(
  cert: HardwareCertificateInfo,
  name: string,
  where: Pkcs11Location,
): ChosenSigner | null {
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
    ...(cert.source === "PKCS11"
      ? {
          pkcs11LibraryPath: where.pkcs11LibraryPath,
          pkcs11Slot: where.pkcs11Slot,
        }
      : {}),
  };
}

/** Forgets the last certificate source and any card software located by hand. */
export function forgetSigningPreferences() {
  for (const key of [LAST_SOURCE_KEY, DRIVERS_KEY]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Blocked storage holds nothing to forget.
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

// The mode is read off the tool's parameters, which also hold the PIN, so storage gets one of
// these constants rather than the caller's string.
const STORED_MODE: Record<SignMode, SignMode> = {
  MANUAL: "MANUAL",
  AUTO: "AUTO",
  DEVICE: "DEVICE",
};

export function rememberSignMode(mode: SignMode) {
  const stored = STORED_MODE[mode];
  if (!stored) return;
  try {
    localStorage.setItem(LAST_SOURCE_KEY, stored);
  } catch {
    // Forgetting the source only costs one click next time.
  }
}

/** Card software the user located by hand, newest first. */
export function loadDriverPaths(): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(DRIVERS_KEY) ?? "null",
    );
    return Array.isArray(value)
      ? value.filter((p): p is string => typeof p === "string" && p.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function rememberDriverPath(path: string) {
  const others = loadDriverPaths().filter((p) => p !== path);
  try {
    localStorage.setItem(
      DRIVERS_KEY,
      JSON.stringify([path, ...others].slice(0, MAX_DRIVERS)),
    );
  } catch {
    // A private window simply asks for the path again.
  }
}
