/**
 * Mock digital IDs, devices and backend replies for the "Sign as" step, shared by every Sign with
 * Certificate story so they all draw the same people and keys.
 */
import type {
  HardwareCertificateInfo,
  HardwareSigningCapabilities,
  Pkcs11LibraryInfo,
} from "@editor/services/hardwareSigningService";
import {
  signerFromCert,
  type HardwareSource,
  type RecentSigner,
} from "@editor/services/recentSignerStore";

export interface MockCert {
  alias: string;
  cn: string;
  issuer: string;
  notAfter: string;
  expired?: boolean;
  serial: string;
  /** On a security key or smart card rather than saved on the computer. */
  onToken: boolean;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
const SOON = new Date(Date.now() + 20 * DAY_MS).toISOString();
const ISSUED = "2024-01-01T00:00:00Z";

export const YUBIKEY: MockCert = {
  alias: "John Doe",
  cn: "John Doe",
  issuer: "Stirling Signing CA",
  notAfter: "2028-03-01T00:00:00Z",
  serial: "1a2b3c4d5e6f7081",
  onToken: true,
};
export const GOV_ID: MockCert = {
  alias: "John Doe (Gov ID)",
  cn: "John Doe",
  issuer: "Gov ID CA 3",
  notAfter: SOON,
  serial: "99aa88bb77cc66dd",
  onToken: true,
};
export const ENTRA: MockCert = {
  alias: "John Doe (Entra)",
  cn: "John Doe",
  issuer: "Microsoft Entra ID",
  notAfter: "2027-06-30T00:00:00Z",
  serial: "0f1e2d3c4b5a6978",
  onToken: false,
};
export const GUID: MockCert = {
  alias: "3f2a9c1e-8b7d-4e6f-a1b2-c3d4e5f6a7b8",
  cn: "3f2a9c1e-8b7d-4e6f-a1b2-c3d4e5f6a7b8",
  issuer: "MS-Organization-Access",
  notAfter: "2035-01-01T00:00:00Z",
  serial: "deadbeefcafe0001",
  onToken: false,
};
export const OLD_CORP: MockCert = {
  alias: "John Doe (Old Corp)",
  cn: "John Doe",
  issuer: "Old Corp CA",
  notAfter: "2024-11-01T00:00:00Z",
  expired: true,
  serial: "0123456789abcdef",
  onToken: true,
};
/** Every ID in the Windows store, in the order the backend lists them. */
export const CERTS = [YUBIKEY, GOV_ID, ENTRA, GUID, OLD_CORP];

// IDs only the card software can see: this key has no Windows minidriver.
export const NITRO_A: MockCert = {
  alias: "John Doe (Qualified)",
  cn: "John Doe",
  issuer: "EU Qualified CA",
  notAfter: "2029-05-01T00:00:00Z",
  serial: "77aa77aa77aa77aa",
  onToken: true,
};
export const NITRO_B: MockCert = {
  alias: "John Doe (Advanced)",
  cn: "John Doe",
  issuer: "EU Advanced CA",
  notAfter: "2029-05-01T00:00:00Z",
  serial: "88bb88bb88bb88bb",
  onToken: true,
};

export const OPENSC: Pkcs11LibraryInfo = {
  name: "OpenSC",
  path: "C:/Program Files/OpenSC Project/OpenSC/pkcs11/opensc-pkcs11.dll",
};
export const YUBIKEY_PIV: Pkcs11LibraryInfo = {
  name: "YubiKey PIV",
  path: "C:/Program Files/Yubico/Yubico PIV Tool/bin/libykcs11.dll",
};
export const MAC_OPENSC: Pkcs11LibraryInfo = {
  name: "OpenSC",
  path: "/Library/OpenSC/lib/opensc-pkcs11.so",
};

export const WINDOWS_CAPS: HardwareSigningCapabilities = {
  desktop: true,
  osName: "Windows 11",
  windowsStoreSupported: true,
  macKeychainSupported: false,
  pkcs11Supported: true,
  detectedLibraries: [OPENSC, YUBIKEY_PIV],
};
export const MAC_CAPS: HardwareSigningCapabilities = {
  desktop: true,
  osName: "macOS 15",
  windowsStoreSupported: false,
  macKeychainSupported: true,
  pkcs11Supported: true,
  detectedLibraries: [MAC_OPENSC],
};
export const MAC_TOKEN_ONLY_CAPS: HardwareSigningCapabilities = {
  ...MAC_CAPS,
  macKeychainSupported: false,
};

const sha256Of = (c: MockCert) => c.serial.padEnd(64, "0");

/** The backend's certificate record for `c` as listed by `source`. */
export function toInfo(
  c: MockCert,
  source: HardwareSource,
): HardwareCertificateInfo {
  return {
    alias: c.alias,
    source,
    subject: `CN=${c.cn}`,
    displaySubject: `CN=${c.cn}`,
    issuer: `CN=${c.issuer}`,
    subjectCommonName: c.cn,
    issuerCommonName: c.issuer,
    serialNumber: c.serial,
    keyAlgorithm: "RSA",
    notBefore: ISSUED,
    notAfter: c.notAfter,
    expired: Boolean(c.expired),
    notYetValid: false,
    onToken: source === "PKCS11" ? null : c.onToken,
    sha256: sha256Of(c),
  };
}

export const storeList = (certs: MockCert[] = CERTS) =>
  certs.map((c) => toInfo(c, "WINDOWS_STORE"));
export const keychainList = () =>
  [YUBIKEY, GOV_ID, OLD_CORP].map((c) => toInfo(c, "MACOS_KEYCHAIN"));
/** What card software lists after the PIN. */
export const tokenCerts = (certs: MockCert[] = [YUBIKEY, GOV_ID, OLD_CORP]) =>
  certs.map((c) => toInfo(c, "PKCS11"));

/** What the store keeps after `c` signed a day ago, built by the store's own constructor. */
export function remembered(
  c: MockCert,
  source: HardwareSource,
  extra: Partial<RecentSigner> = {},
): RecentSigner {
  const signer = signerFromCert(
    toInfo(c, source),
    c.cn,
    { pkcs11LibraryPath: extra.pkcs11LibraryPath },
    Date.now() - DAY_MS,
  );
  if (!signer) throw new Error(`${source} IDs are never remembered`);
  return { ...signer, ...extra };
}

export const PIN_OK = "123456";
/** The backend's wording for a rejected PIN; the frontend classifies it by the word "PIN". */
export const PIN_TEXT =
  "The token rejected the PIN. Check it before trying again: repeated wrong PINs lock the token.";
/** The raw PKCS#11 failure when no token is inserted. */
export const NO_TOKEN =
  "Failed to initialise the PKCS#11 driver: slotListIndex is 0 but token only has 0 slots";

export interface MockReply {
  json: unknown;
  status?: number;
}

/** `/pkcs11-certificates` for a PIN: the certificates for PIN_OK, else a rejection. */
export function pinReply(pin: string | null, certs: unknown[]): MockReply {
  return pin === PIN_OK
    ? { json: certs }
    : { status: 400, json: { detail: PIN_TEXT } };
}

export const PERSONAL: MockCert = {
  alias: "John Doe (Personal)",
  cn: "John Doe",
  issuer: "Sectigo Personal CA",
  notAfter: "2027-09-15T00:00:00Z",
  serial: "5c5c5c5c5c5c5c5c",
  onToken: false,
};
export const NATIONAL_EID: MockCert = {
  alias: "John Doe (eID)",
  cn: "John Doe",
  issuer: "National eID CA",
  notAfter: "2030-02-28T00:00:00Z",
  serial: "e1d0e1d0e1d0e1d0",
  onToken: true,
};
export const CODE_SIGNING: MockCert = {
  alias: "John Doe (Code signing)",
  cn: "John Doe",
  issuer: "DigiCert Code Signing CA",
  notAfter: "2027-12-20T00:00:00Z",
  serial: "c0dec0dec0dec0de",
  onToken: true,
};

/**
 * Every key the Panel story can plug in, each with where it is read from: the Windows store, or
 * only through card software (a key with no Windows minidriver).
 */
export const DEVICE_KEYS = {
  yubikey: { cert: YUBIKEY, readBy: "store", label: "YubiKey 5 NFC" },
  govId: {
    cert: GOV_ID,
    readBy: "store",
    label: "Gov ID smart card (expires soon)",
  },
  eid: {
    cert: NATIONAL_EID,
    readBy: "store",
    label: "National eID smart card",
  },
  windowsHello: {
    cert: ENTRA,
    readBy: "store",
    label: "Windows Hello (Entra)",
  },
  personal: {
    cert: PERSONAL,
    readBy: "store",
    label: "Saved on this computer",
  },
  deviceCert: {
    cert: GUID,
    readBy: "store",
    label: "Device certificate (GUID name)",
  },
  codeSigning: {
    cert: CODE_SIGNING,
    readBy: "store",
    label: "Feitian ePass2003",
  },
  expired: {
    cert: OLD_CORP,
    readBy: "store",
    label: "SafeNet eToken (expired)",
  },
  nitroQualified: {
    cert: NITRO_A,
    readBy: "cardSoftware",
    label: "Nitrokey HSM 2: qualified",
  },
  nitroAdvanced: {
    cert: NITRO_B,
    readBy: "cardSoftware",
    label: "Nitrokey HSM 2: advanced",
  },
} as const satisfies Record<
  string,
  { cert: MockCert; readBy: "store" | "cardSoftware"; label: string }
>;

export type DeviceKeyId = keyof typeof DEVICE_KEYS;
export const DEVICE_KEY_IDS = Object.keys(DEVICE_KEYS) as DeviceKeyId[];

const keysReadBy = (
  ids: readonly DeviceKeyId[],
  readBy: "store" | "cardSoftware",
) =>
  ids
    .filter((id) => DEVICE_KEYS[id].readBy === readBy)
    .map((id) => DEVICE_KEYS[id].cert);

/** The Windows store's listing with only `ids` plugged in. */
export const storeListOf = (ids: readonly DeviceKeyId[]) =>
  storeList(keysReadBy(ids, "store"));

/** What OpenSC lists after the PIN with only `ids` plugged in. */
export const cardSoftwareCertsOf = (ids: readonly DeviceKeyId[]) =>
  tokenCerts(keysReadBy(ids, "cardSoftware"));
