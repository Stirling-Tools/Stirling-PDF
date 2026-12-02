import type { IconName } from "@editor/ui/Icon";
import type {
  HardwareCertificateInfo,
  HardwareKeyDevice,
} from "@editor/services/hardwareSigningService";

/** A certificate as the picker lists it, with the card software that read it. */
export interface ListedCertificate {
  cert: HardwareCertificateInfo;
  /** Stable across refreshes of the same source. */
  key: string;
  /** PKCS#11 library that listed it; absent for OS-store certificates. */
  driverPath?: string;
  /** PKCS#11 slot ID of the token that holds it, when the listing said. */
  slot?: number;
}

export type ExpiryState = "ok" | "soon" | "expired" | "notYetValid";

export interface Expiry {
  state: ExpiryState;
  /** notBefore for notYetValid, notAfter otherwise; null when unparseable. */
  date: Date | null;
  daysLeft: number | null;
}

export const EXPIRING_SOON_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuidish = (s?: string | null) => !s || GUID.test(s.trim());

// ICP-Brasil names end in ":" plus the holder's CPF (11 digits) or CNPJ (14); keep the tax ID off screen.
const withoutTaxId = (name: string) => name.replace(/:(\d{11}|\d{14})$/, "");

// A GUID-only subject (Microsoft device certs) is unreadable; the Windows friendly name beats it.
export const digitalIdName = (cert: HardwareCertificateInfo): string => {
  if (cert.subjectCommonName && !isGuidish(cert.subjectCommonName)) {
    return withoutTaxId(cert.subjectCommonName);
  }
  if (cert.alias && !isGuidish(cert.alias)) {
    return withoutTaxId(cert.alias);
  }
  return cert.subjectCommonName || cert.alias;
};

export const listedKey = (
  cert: HardwareCertificateInfo,
  driverPath?: string,
): string => `${cert.source}|${driverPath ?? ""}|${cert.alias}`;

export function expiryOf(
  cert: Pick<
    HardwareCertificateInfo,
    "notBefore" | "notAfter" | "expired" | "notYetValid"
  >,
  now: Date = new Date(),
): Expiry {
  const parse = (iso?: string) => {
    if (!iso) return null;
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  // The date decides when there is one: the listed flag is a snapshot that goes stale once
  // notBefore passes while the list stays open.
  const notBefore = parse(cert.notBefore);
  const notYetValid = notBefore
    ? notBefore.getTime() > now.getTime()
    : cert.notYetValid;
  if (notYetValid) {
    return { state: "notYetValid", date: notBefore, daysLeft: null };
  }
  const notAfter = parse(cert.notAfter);
  if (cert.expired || (notAfter && notAfter.getTime() <= now.getTime())) {
    return { state: "expired", date: notAfter, daysLeft: null };
  }
  if (!notAfter) {
    return { state: "ok", date: null, daysLeft: null };
  }
  const daysLeft = Math.max(
    0,
    Math.ceil((notAfter.getTime() - now.getTime()) / DAY_MS),
  );
  return {
    state: daysLeft <= EXPIRING_SOON_DAYS ? "soon" : "ok",
    date: notAfter,
    daysLeft,
  };
}

/**
 * When the soonest `notBefore` or `notAfter` still ahead arrives (epoch ms), or null when none
 * is. Validity is read at render time, so this is when a list must render again to stay true.
 */
export function nextValidityChange(
  certs: Pick<HardwareCertificateInfo, "notBefore" | "notAfter">[],
  now: Date = new Date(),
): number | null {
  const ahead = certs
    .flatMap((c) => [c.notBefore, c.notAfter])
    .map((iso) => (iso ? new Date(iso).getTime() : Number.NaN))
    .filter((t) => !Number.isNaN(t) && t > now.getTime());
  return ahead.length ? Math.min(...ahead) : null;
}

/** Valid right now: the listed flags can lag behind `notAfter` passing while the list is open. */
export const canSign = (
  cert: HardwareCertificateInfo,
  now: Date = new Date(),
) => {
  const { state } = expiryOf(cert, now);
  return state !== "expired" && state !== "notYetValid";
};

/**
 * Drops login certificates when anything else can sign: a PIV, CAC or eID card's login cert
 * shares the signing cert's name, so listing both invites the wrong pick.
 */
export const withoutLoginCertificates = <
  T extends { cert: HardwareCertificateInfo },
>(
  listed: T[],
  now: Date = new Date(),
): T[] =>
  listed.some((e) => !e.cert.loginOnly && canSign(e.cert, now))
    ? listed.filter((e) => !e.cert.loginOnly)
    : listed;

/** Machine-issued IDs (Entra/Intune device certificates) that only have a GUID for a name. */
export const isSystemCertificate = (cert: HardwareCertificateInfo) =>
  isGuidish(cert.subjectCommonName) && isGuidish(cert.alias);

/**
 * Drops token certificates the OS store already lists: the store copy signs with
 * the OS's own PIN prompt, so it is the one to keep. A store copy whose device is out
 * gives way to a token copy that could be read, so the certificate stays usable.
 */
export function mergeSources(
  osStore: ListedCertificate[],
  tokens: ListedCertificate[],
): ListedCertificate[] {
  const tokenShas = new Set(tokens.map((e) => e.cert.sha256));
  const kept = osStore.filter(
    (e) =>
      !(
        e.cert.device?.present === false &&
        e.cert.sha256 &&
        tokenShas.has(e.cert.sha256)
      ),
  );
  const seen = new Set(
    kept.map((e) => e.cert.sha256).filter((s): s is string => Boolean(s)),
  );
  const merged = [...kept];
  for (const entry of tokens) {
    const sha = entry.cert.sha256;
    if (sha && seen.has(sha)) continue;
    if (sha) seen.add(sha);
    merged.push(entry);
  }
  return merged;
}

/**
 * The shortest serial-number suffixes, at least six characters, that tell these serials apart;
 * a serial no suffix can separate from another keeps its whole value.
 */
export function distinguishingSuffixes(serials: string[]): string[] {
  const longest = Math.max(0, ...serials.map((s) => s.length));
  for (let length = 6; length < longest; length++) {
    const suffixes = serials.map((s) => s.slice(-length));
    if (new Set(suffixes).size === serials.length) return suffixes;
  }
  return serials;
}

/** Basename of a library path, for drivers the user added by path. */
export const driverDisplayName = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** What a location line or an "insert" prompt can honestly say about where a key lives. */
export type KeyLocation =
  | { kind: "labelled"; label: string }
  | { kind: "smartCardIn"; reader: string }
  | { kind: "builtIn" }
  | { kind: "saved" }
  | { kind: "securityKey" }
  | { kind: "tokenOrCard" }
  | { kind: "none" };

export interface KeyHolder {
  source?: HardwareCertificateInfo["source"];
  onToken?: boolean | null;
  device?: HardwareKeyDevice;
}

const HELLO = /hello|touch id/i;

/**
 * The device, unless it says nothing about the key: an unknown kind with no removable flag
 * defers to onToken, which Windows reads from the key itself when the provider is unclassified.
 */
const informativeDevice = (holder: KeyHolder) => {
  const device = holder.device;
  if (!device) return undefined;
  return device.kind === "unknown" && device.removable == null
    ? undefined
    : device;
};

/** Icon for where a key lives. Without device metadata, onToken still separates a key from this computer. */
export function keyIcon(holder: KeyHolder): IconName {
  const device = informativeDevice(holder);
  if (device) {
    switch (device.kind) {
      case "usb-token":
        return "usb";
      case "smart-card":
        return "id-card";
      case "platform":
        return HELLO.test(device.label) ? "fingerprint" : "cpu";
      case "remote":
        return "cloud";
      case "software":
        return "file-key";
      default:
        return "key";
    }
  }
  if (holder.source === "SERVER") return "server";
  if (holder.source === "PKCS11" || holder.onToken === true) {
    return "key-round";
  }
  if (holder.onToken === false) return "laptop";
  return "key";
}

export function keyLocation(holder: KeyHolder): KeyLocation {
  const label = holder.device?.label?.trim();
  const device = informativeDevice(holder);
  if (!device && label && holder.device?.kind === "unknown") {
    return { kind: "labelled", label };
  }
  if (device) {
    switch (device.kind) {
      case "usb-token":
        return label ? { kind: "labelled", label } : { kind: "securityKey" };
      case "smart-card":
        return label
          ? { kind: "smartCardIn", reader: label }
          : { kind: "tokenOrCard" };
      case "platform":
        return label ? { kind: "labelled", label } : { kind: "builtIn" };
      case "software":
        return { kind: "saved" };
      default:
        return label ? { kind: "labelled", label } : { kind: "none" };
    }
  }
  if (holder.source === "PKCS11" || holder.onToken === true) {
    return { kind: "tokenOrCard" };
  }
  if (holder.onToken === false) return { kind: "saved" };
  return { kind: "none" };
}

/** Lives on something the user can unplug, so it can be absent and must stay plugged in to sign. */
export function isRemovable(holder: KeyHolder): boolean {
  const device = informativeDevice(holder);
  if (device?.removable != null) return device.removable;
  if (device)
    return device.kind === "usb-token" || device.kind === "smart-card";
  return holder.source === "PKCS11" || holder.onToken === true;
}

/** What to ask the user to insert. A product name only when the device itself reported it. */
export type InsertPrompt =
  | { kind: "named"; device: string }
  | { kind: "smartCard" }
  | { kind: "securityKey" };

export function insertPrompt(holder: KeyHolder): InsertPrompt {
  const device = holder.device;
  if (device?.kind === "smart-card") return { kind: "smartCard" };
  if (device?.kind === "usb-token" && device.label?.trim()) {
    return { kind: "named", device: device.label.trim() };
  }
  return { kind: "securityKey" };
}
