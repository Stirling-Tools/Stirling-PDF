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

/** A token a PKCS#11 module reports, read without logging in. */
export interface Pkcs11TokenInfo {
  /** The PKCS#11 slot ID, which a sign request's `pkcs11Slot` takes. */
  slot: number;
  label: string;
  manufacturer?: string | null;
  model?: string | null;
  /** The token's own serial: tells two tokens with one label apart. */
  serial?: string | null;
  kind?: HardwareKeyKind;
  present: boolean;
  /** The reader has its own PIN pad: the app must not ask for or send a PIN. */
  protectedAuthPath?: boolean;
  /**
   * The token needs its PIN before it signs. With no `certificates`, its IDs are private
   * objects that only appear after login, so the token still asks for the PIN.
   */
  loginRequired?: boolean;
  /** Public certificate objects, listed before any PIN. */
  certificates: HardwareCertificateInfo[];
}

/** One poll of what is plugged in. `revision` changes whenever any of it does. */
export interface HardwarePresence {
  revision: string;
}

/**
 * Why a token read or login failed. The backend sends `code` on newer builds; older ones only
 * word the reason, so `pinErrorCode` falls back to matching it.
 */
export type HardwareErrorCode =
  | "PIN_INCORRECT"
  | "PIN_COUNT_LOW"
  | "PIN_FINAL_TRY"
  | "PIN_LOCKED"
  | "TOKEN_ABSENT"
  | "UNKNOWN";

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

/** Logs in with the PIN and lists the token's certificates. A PIN-pad reader takes no PIN. */
export async function listPkcs11Certificates(params: {
  libraryPath: string;
  slot?: number;
  pin?: string;
}): Promise<HardwareCertificateInfo[]> {
  const response = await apiClient.post<HardwareCertificateInfo[]>(
    `${BASE}/pkcs11-certificates`,
    {
      libraryPath: params.libraryPath,
      slot: params.slot ?? null,
      pin: params.pin ?? null,
    },
    ROUTING,
  );
  return response.data;
}

const isAbort = (error: unknown) =>
  (error as { name?: string; code?: string })?.name === "CanceledError" ||
  (error as { code?: string })?.code === "ERR_CANCELED";

/**
 * Tokens and their public certificates without a PIN. Null when the backend cannot list them
 * (it predates the endpoint, or the module refused), so callers ask for the PIN first instead.
 */
export async function listPkcs11Tokens(
  params: { libraryPath: string; slot?: number },
  signal?: AbortSignal,
): Promise<Pkcs11TokenInfo[] | null> {
  try {
    const response = await apiClient.post<Pkcs11TokenInfo[]>(
      `${BASE}/pkcs11-tokens`,
      { libraryPath: params.libraryPath, slot: params.slot ?? null },
      { ...ROUTING, signal },
    );
    return Array.isArray(response.data) ? response.data : null;
  } catch (error) {
    if (isAbort(error)) throw error;
    return null;
  }
}

/**
 * A cheap fingerprint of the connected readers, tokens and store contents, safe to poll: it
 * never opens a key store or loads an unlisted module. Null when the backend cannot answer,
 * so callers fall back to re-listing the OS store.
 */
export async function getHardwarePresence(
  signal?: AbortSignal,
): Promise<HardwarePresence | null> {
  try {
    const response = await apiClient.get<HardwarePresence>(`${BASE}/presence`, {
      ...ROUTING,
      signal,
    });
    return typeof response.data?.revision === "string" ? response.data : null;
  } catch (error) {
    if (isAbort(error)) throw error;
    return null;
  }
}

const KNOWN_CODES: readonly HardwareErrorCode[] = [
  "PIN_INCORRECT",
  "PIN_COUNT_LOW",
  "PIN_FINAL_TRY",
  "PIN_LOCKED",
  "TOKEN_ABSENT",
];

/**
 * Classifies a failed token read. Must stay in sync with HardwareKeyStoreService.pinRejected():
 * until the backend sends `code`, its message containing the word "PIN" is the only signal.
 */
export async function hardwareErrorCode(
  error: unknown,
): Promise<HardwareErrorCode> {
  const data = await normalizeAxiosErrorData(
    (error as { response?: { data?: unknown } })?.response?.data,
  );
  if (data && typeof data === "object") {
    const { code, detail, message } = data as {
      code?: unknown;
      detail?: unknown;
      message?: unknown;
    };
    const known = KNOWN_CODES.find((c) => c === code);
    if (known) return known;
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
