import apiClient from "@editor/services/apiClient";
import { normalizeAxiosErrorData } from "@editor/services/errorUtils";

/**
 * What holds a key. `usb-token` and `smart-card` come only from reader-name or module tables;
 * removable hardware without that evidence is `smart-card`, and no evidence at all is `unknown`.
 */
export type HardwareKeyKind =
  | "usb-token"
  | "smart-card"
  | "platform"
  | "remote"
  | "software"
  | "unknown";

/** The physical holder of a key, when the backend can name it. Every field past `label` is a hint. */
export interface HardwareKeyDevice {
  kind: HardwareKeyKind;
  /** Reader name, token label, "Windows Hello", ...: shown as-is, never guessed by the UI. */
  label: string;
  /** Tooltip text only; never a logo. */
  manufacturer?: string | null;
  removable?: boolean | null;
  /** False: the certificate is known but its device is not connected. Never a reason to hide it. */
  present?: boolean | null;
  /** Raw evidence (KSP name, module file, tokenID prefix), for diagnostics. */
  provider?: string | null;
}

/** A signing certificate: one held on a hardware source, or the server's own. */
export interface HardwareCertificateInfo {
  alias: string;
  source: "WINDOWS_STORE" | "MACOS_KEYCHAIN" | "PKCS11" | "SERVER";
  subject: string;
  displaySubject: string;
  issuer: string;
  subjectCommonName: string;
  issuerCommonName: string;
  serialNumber: string;
  keyAlgorithm: string;
  notBefore: string;
  notAfter: string;
  expired: boolean;
  notYetValid: boolean;
  /** True on a smart card or security key, false on this device, null when the source cannot tell. */
  onToken?: boolean | null;
  /** SHA-256 fingerprint, lowercase hex; sent back so signing refuses any other certificate. */
  sha256?: string;
  /** A login (authentication) certificate rather than the card's document-signing one. */
  loginOnly?: boolean;
  /** Optional: older backends do not name the device, and the UI falls back to onToken. */
  device?: HardwareKeyDevice;
}

export interface Pkcs11LibraryInfo {
  name: string;
  path: string;
}

export interface HardwareSigningCapabilities {
  desktop: boolean;
  osName: string;
  windowsStoreSupported: boolean;
  macKeychainSupported: boolean;
  pkcs11Supported: boolean;
  detectedLibraries: Pkcs11LibraryInfo[];
}

/** Why a token login failed: a rejected PIN, or anything else. */
export type HardwareErrorCode = "PIN_INCORRECT" | "UNKNOWN";

const BASE = "/api/v1/security/cert-sign/hardware";
// Routes discovery like signing itself: to the bundled backend that holds the keys. Callers
// show failures inline, so the global error toast would only repeat them.
const ROUTING = { endpointName: "cert-sign", suppressErrorToast: true };

export async function getHardwareSigningCapabilities(): Promise<HardwareSigningCapabilities> {
  const response = await apiClient.get<HardwareSigningCapabilities>(
    `${BASE}/capabilities`,
    ROUTING,
  );
  return response.data;
}

export async function listWindowsCertificates(
  signal?: AbortSignal,
): Promise<HardwareCertificateInfo[]> {
  const response = await apiClient.get<HardwareCertificateInfo[]>(
    `${BASE}/windows-certificates`,
    { ...ROUTING, signal },
  );
  return response.data;
}

export async function listMacKeychainCertificates(
  signal?: AbortSignal,
): Promise<HardwareCertificateInfo[]> {
  const response = await apiClient.get<HardwareCertificateInfo[]>(
    `${BASE}/macos-certificates`,
    { ...ROUTING, signal },
  );
  return response.data;
}

/** Logs in with the PIN and lists the token's certificates. */
export async function listPkcs11Certificates(params: {
  libraryPath: string;
  slot?: number;
  pin: string;
}): Promise<HardwareCertificateInfo[]> {
  const response = await apiClient.post<HardwareCertificateInfo[]>(
    `${BASE}/pkcs11-certificates`,
    {
      libraryPath: params.libraryPath,
      slot: params.slot ?? null,
      pin: params.pin,
    },
    ROUTING,
  );
  return response.data;
}

/**
 * Classifies a failed token login. Must stay in sync with HardwareKeyStoreService.pinRejected():
 * its message containing the word "PIN" is the only signal.
 */
export async function hardwareErrorCode(
  error: unknown,
): Promise<HardwareErrorCode> {
  const data = await normalizeAxiosErrorData(
    (error as { response?: { data?: unknown } })?.response?.data,
  );
  if (data && typeof data === "object") {
    const { detail, message } = data as {
      detail?: unknown;
      message?: unknown;
    };
    const reason = typeof detail === "string" ? detail : String(message ?? "");
    if (/\bPIN\b/.test(reason)) return "PIN_INCORRECT";
  }
  return "UNKNOWN";
}

/** The certificate server-side signing uses, or null when the server has none to offer. */
export async function getServerSigningCertificate(): Promise<HardwareCertificateInfo | null> {
  try {
    const response = await apiClient.get<HardwareCertificateInfo>(
      "/api/v1/security/cert-sign/server-certificate",
      ROUTING,
    );
    return response.data;
  } catch {
    return null;
  }
}
