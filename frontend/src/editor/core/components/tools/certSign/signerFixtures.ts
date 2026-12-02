/**
 * Mock digital IDs, devices and backend replies for the "Sign as" step, shared by every Sign with
 * Certificate story so they all draw the same people and keys.
 */
import type {
  HardwareCertificateInfo,
  HardwareErrorCode,
  HardwareKeyKind,
  HardwareSigningCapabilities,
  Pkcs11LibraryInfo,
  Pkcs11TokenInfo,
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
  device: { kind: HardwareKeyKind; label: string; manufacturer?: string };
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
  device: { kind: "usb-token", label: "YubiKey 5 NFC", manufacturer: "Yubico" },
};
export const GOV_ID: MockCert = {
  alias: "John Doe (Gov ID)",
  cn: "John Doe",
  issuer: "Gov ID CA 3",
  notAfter: SOON,
  serial: "99aa88bb77cc66dd",
  device: { kind: "smart-card", label: "Identiv uTrust 3700 F" },
};
export const ENTRA: MockCert = {
  alias: "John Doe (Entra)",
  cn: "John Doe",
  issuer: "Microsoft Entra ID",
  notAfter: "2027-06-30T00:00:00Z",
  serial: "0f1e2d3c4b5a6978",
  device: { kind: "platform", label: "Windows Hello (TPM)" },
};
export const GUID: MockCert = {
  alias: "3f2a9c1e-8b7d-4e6f-a1b2-c3d4e5f6a7b8",
  cn: "3f2a9c1e-8b7d-4e6f-a1b2-c3d4e5f6a7b8",
  issuer: "MS-Organization-Access",
  notAfter: "2035-01-01T00:00:00Z",
  serial: "deadbeefcafe0001",
  device: { kind: "software", label: "This computer" },
};
export const OLD_CORP: MockCert = {
  alias: "John Doe (Old Corp)",
  cn: "John Doe",
  issuer: "Old Corp CA",
  notAfter: "2024-11-01T00:00:00Z",
  expired: true,
  serial: "0123456789abcdef",
  device: { kind: "usb-token", label: "SafeNet eToken 5110" },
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
  device: { kind: "usb-token", label: "Nitrokey HSM 2" },
};
export const NITRO_B: MockCert = {
  alias: "John Doe (Advanced)",
  cn: "John Doe",
  issuer: "EU Advanced CA",
  notAfter: "2029-05-01T00:00:00Z",
  serial: "88bb88bb88bb88bb",
  device: { kind: "usb-token", label: "Nitrokey HSM 2" },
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

const TOKEN_KINDS: HardwareKeyKind[] = ["usb-token", "smart-card"];
const isRemovableKind = (c: MockCert) => TOKEN_KINDS.includes(c.device.kind);
const sha256Of = (c: MockCert) => c.serial.padEnd(64, "0");

export interface CertificateInfoOptions {
  /** False mimics today's backend, which does not name the device. */
  withDevice: boolean;
  present?: boolean;
}

/** The backend's certificate record for `c` as listed by `source`. */
export function toInfo(
  c: MockCert,
  source: HardwareSource,
  { withDevice, present = true }: CertificateInfoOptions,
): HardwareCertificateInfo {
  const removable = isRemovableKind(c);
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
    onToken: source === "PKCS11" ? null : removable,
    sha256: sha256Of(c),
    ...(withDevice
      ? { device: { ...c.device, removable, present } }
      : undefined),
  };
}

/**
 * "next" is the backend the design assumes: device names and presence, `/presence`, token
 * listing without a PIN, typed PIN errors. "today" has none of them.
 */
export type MockBackend = "next" | "today";

const listedBy =
  (source: HardwareSource) => (backend: MockBackend, certs: MockCert[]) =>
    certs.map((c) => toInfo(c, source, { withDevice: backend === "next" }));

export const storeList = (backend: MockBackend, certs: MockCert[] = CERTS) =>
  listedBy("WINDOWS_STORE")(backend, certs);
export const keychainList = (backend: MockBackend) =>
  listedBy("MACOS_KEYCHAIN")(backend, [YUBIKEY, GOV_ID, OLD_CORP]);
export const tokenCerts = (
  backend: MockBackend,
  certs: MockCert[] = [YUBIKEY, GOV_ID, OLD_CORP],
) => listedBy("PKCS11")(backend, certs);

/** A token as `/pkcs11-tokens` reports it: read without a PIN, certificates included. */
export function tokenOf(
  label: string,
  certs: MockCert[],
  extra: Partial<Pkcs11TokenInfo> = {},
): Pkcs11TokenInfo {
  return {
    slot: 0,
    label,
    kind: certs[0]?.device.kind ?? "usb-token",
    manufacturer: certs[0]?.device.manufacturer,
    present: true,
    loginRequired: true,
    certificates: certs.map((c) => toInfo(c, "PKCS11", { withDevice: true })),
    ...extra,
  };
}

/** What the store keeps after `c` signed a day ago, built by the store's own constructor. */
export function remembered(
  c: MockCert,
  source: HardwareSource,
  extra: Partial<RecentSigner> = {},
): RecentSigner {
  const signer = signerFromCert(
    toInfo(c, source, { withDevice: true }),
    c.cn,
    { pkcs11LibraryPath: extra.pkcs11LibraryPath },
    Date.now() - DAY_MS,
  );
  if (!signer) throw new Error(`${source} IDs are never remembered`);
  return { ...signer, ...extra };
}

export const PIN_OK = "123456";
/** The backend's message for a rejected PIN. The frontend never reads it, only `code`. */
export const PIN_TEXT =
  "The token rejected the PIN. Check it before trying again: repeated wrong PINs lock the token.";
/** Each wrong PIN that makes the newer backend answer with a typed code. */
export const PIN_CODES: Record<string, HardwareErrorCode> = {
  "000000": "PIN_INCORRECT",
  "111111": "PIN_COUNT_LOW",
  "222222": "PIN_FINAL_TRY",
  "333333": "PIN_LOCKED",
};
/** The raw PKCS#11 failure when no token is inserted. */
export const NO_TOKEN =
  "Failed to initialise the PKCS#11 driver: slotListIndex is 0 but token only has 0 slots";

export interface MockReply {
  json: unknown;
  status?: number;
}

/**
 * `/pkcs11-certificates` for a PIN: the certificates for PIN_OK, else a rejection. `typedCodes`
 * adds the newer backend's `code`; without it the frontend shows a generic unlock error.
 */
export function pinReply(
  pin: string | null,
  certs: unknown[],
  typedCodes: boolean,
): MockReply {
  if (pin === PIN_OK) return { json: certs };
  const code = pin ? PIN_CODES[pin] : undefined;
  return typedCodes && code
    ? { status: 400, json: { detail: PIN_TEXT, code } }
    : { status: 400, json: { detail: PIN_TEXT } };
}

/** What each detected card software reads without a PIN: the YubiKey through OpenSC, nothing through the PIV tool. */
export function defaultTokens(libraryPath: string): Pkcs11TokenInfo[] {
  if (libraryPath === YUBIKEY_PIV.path) return [];
  return [tokenOf("YubiKey 5 NFC", [YUBIKEY, OLD_CORP])];
}

/** A token whose IDs are private objects: present, but nothing to list until its PIN. */
export const privateIdTokens = (): Pkcs11TokenInfo[] => [
  tokenOf("Nitrokey HSM 2", []),
];

/** A key with no Windows minidriver: only the card software lists its IDs. */
export const nitroTokens = (): Pkcs11TokenInfo[] => [
  tokenOf("Nitrokey HSM 2", [NITRO_A, NITRO_B]),
];

export const PERSONAL: MockCert = {
  alias: "John Doe (Personal)",
  cn: "John Doe",
  issuer: "Sectigo Personal CA",
  notAfter: "2027-09-15T00:00:00Z",
  serial: "5c5c5c5c5c5c5c5c",
  device: { kind: "software", label: "This computer" },
};
export const NATIONAL_EID: MockCert = {
  alias: "John Doe (eID)",
  cn: "John Doe",
  issuer: "National eID CA",
  notAfter: "2030-02-28T00:00:00Z",
  serial: "e1d0e1d0e1d0e1d0",
  device: { kind: "smart-card", label: "HID OMNIKEY 3121" },
};
export const CODE_SIGNING: MockCert = {
  alias: "John Doe (Code signing)",
  cn: "John Doe",
  issuer: "DigiCert Code Signing CA",
  notAfter: "2027-12-20T00:00:00Z",
  serial: "c0dec0dec0dec0de",
  device: {
    kind: "usb-token",
    label: "Feitian ePass2003",
    manufacturer: "Feitian",
  },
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
  storeList("next", keysReadBy(ids, "store"));

/** OpenSC's tokens with only `ids` plugged in, one token per device. */
export function cardSoftwareTokensOf(
  ids: readonly DeviceKeyId[],
  libraryPath: string,
): Pkcs11TokenInfo[] {
  if (libraryPath !== OPENSC.path) return [];
  const byDevice = new Map<string, MockCert[]>();
  for (const cert of keysReadBy(ids, "cardSoftware")) {
    byDevice.set(cert.device.label, [
      ...(byDevice.get(cert.device.label) ?? []),
      cert,
    ]);
  }
  return [...byDevice].map(([label, certs], slot) =>
    tokenOf(label, certs, { slot }),
  );
}
