import { BaseParameters } from "@editor/types/parameters";
import type { PdfBox } from "@editor/services/signatureFieldLayout";
import {
  useBaseParameters,
  BaseParametersHook,
} from "@editor/hooks/tools/shared/useBaseParameters";

export type StampGraphic = "NAME" | "IMAGE" | "NONE";

/** PAdES baseline levels (ETSI EN 319 142-1); each adds to the one before. */
export type PadesLevel = "B-B" | "B-T" | "B-LT" | "B-LTA";

/** A PAdES level, or AUTO for the highest one up to B-LT the certificate and network allow. */
export type SignatureLevel = "AUTO" | PadesLevel;

/** Lowest to highest, so a level's index is its rank. */
export const PADES_LEVELS: readonly PadesLevel[] = [
  "B-B",
  "B-T",
  "B-LT",
  "B-LTA",
];

export const SIGNATURE_LEVELS: readonly SignatureLevel[] = [
  "AUTO",
  ...PADES_LEVELS,
];

/**
 * Reads a level the way the server's signing policy does: case-insensitive, `_` for `-`, and
 * `AUTOMATIC` for `AUTO`. Blank and unknown values give null.
 */
export function normaliseSignatureLevel(
  value: string | null | undefined,
): SignatureLevel | null {
  const level = value?.trim().toUpperCase().replaceAll("_", "-");
  const named = level === "AUTOMATIC" ? "AUTO" : level;
  return (SIGNATURE_LEVELS as readonly string[]).includes(named ?? "")
    ? (named as SignatureLevel)
    : null;
}

/** The level the server signs at when a request names none: its default, raised to its minimum. */
export function serverSignatureLevel(
  defaultLevel: string | null | undefined,
  minimumLevel: string | null | undefined,
): SignatureLevel {
  const level = normaliseSignatureLevel(defaultLevel) ?? "B-B";
  const minimum = normaliseSignatureLevel(minimumLevel);
  if (level === "AUTO" || !minimum || minimum === "AUTO") return level;
  return PADES_LEVELS.indexOf(level) < PADES_LEVELS.indexOf(minimum)
    ? minimum
    : level;
}

/** 0 signs; 1 to 3 certify, allowing no changes, form filling and signing, or also comments. */
export type CertificationLevel = 0 | 1 | 2 | 3;

export interface CertSignParameters extends BaseParameters {
  // Where the signing certificate comes from:
  //  MANUAL = upload a keystore file, AUTO = server certificate,
  //  DEVICE = a certificate held on this machine (Windows store or USB PKCS#11 token, desktop only).
  //  PERSONAL = the certificate the server keeps for this account (signing requests only).
  signMode: "MANUAL" | "AUTO" | "DEVICE" | "PERSONAL";
  // For MANUAL this is the uploaded file format; for DEVICE it is the hardware kind
  // (WINDOWS_STORE, MACOS_KEYCHAIN or PKCS11). Hardware kinds are only offered in the desktop app.
  certType:
    | ""
    | "PEM"
    | "PKCS12"
    | "PFX"
    | "JKS"
    | "WINDOWS_STORE"
    | "MACOS_KEYCHAIN"
    | "PKCS11";
  privateKeyFile?: File;
  certFile?: File;
  p12File?: File;
  jksFile?: File;
  password: string;

  // Hardware signing (desktop only)
  alias?: string;
  pkcs11LibraryPath?: string;
  pkcs11Slot?: number;

  /** Fingerprint of the certificate the user reviewed (server or digital ID); sent at signing only. */
  expectedCertificateSha256?: string;
  /** The chosen keychain ID was on a security key, so a copy elsewhere must not sign. */
  requireToken?: boolean;

  // Signature appearance options
  showSignature: boolean;
  reason: string;
  location: string;
  name: string;
  pageNumber: number;
  /** Beside the details: the name, the signer's own image, or nothing. */
  stampGraphic: StampGraphic;
  /** The signer's image (a handwritten signature, a seal) for the IMAGE graphic. */
  signatureImage?: File;
  /** The server's signature logo faded behind the whole stamp. */
  showWatermark: boolean;
  showCertificateDetails: boolean;
  /** An empty signature field to sign into; it brings its own page and box. */
  fieldName?: string;
  /** Box on pageNumber in PDF user space; unset leaves the server's default corner. */
  stampBox?: PdfBox;

  /** Unset uses the server's configured default level. */
  signatureLevel?: SignatureLevel;
  /** Time-stamp authority for B-T and above; unset uses the server's default. */
  tsaUrl?: string;
  certificationLevel: CertificationLevel;
}

export const defaultParameters: CertSignParameters = {
  signMode: "MANUAL",
  certType: "",
  password: "",
  showSignature: false,
  reason: "",
  location: "",
  name: "",
  pageNumber: 1,
  stampGraphic: "NAME",
  showWatermark: true,
  showCertificateDetails: false,
  certificationLevel: 0,
};

export type CertSignParametersHook = BaseParametersHook<CertSignParameters>;

/** Whether these parameters are complete enough to run. Shared by the tool's settings
 * hook and its operationConfig, so the editor and the pipeline builder agree. */
export function validateCertSignParameters(
  params: CertSignParameters,
): boolean {
  if (
    params.showSignature &&
    params.stampGraphic === "IMAGE" &&
    !params.signatureImage
  ) {
    return false;
  }

  // Auto mode (server certificate) - no additional validation needed
  if (params.signMode === "AUTO" || params.signMode === "PERSONAL") {
    return true;
  }

  // Manual mode - requires certificate type and files
  if (!params.certType) {
    return false;
  }

  // Check for required files based on cert type
  switch (params.certType) {
    case "PEM":
      return !!(params.privateKeyFile && params.certFile);
    case "PKCS12":
    case "PFX":
      return !!params.p12File;
    case "JKS":
      return !!params.jksFile;
    case "WINDOWS_STORE":
    case "MACOS_KEYCHAIN":
      // Need a chosen certificate from the OS store.
      return !!params.alias;
    case "PKCS11":
      // Need a driver library and a chosen certificate on the token.
      return !!(params.pkcs11LibraryPath && params.alias);
    default:
      return false;
  }
}

export const useCertSignParameters = (): CertSignParametersHook => {
  return useBaseParameters({
    defaultParameters,
    endpointName: "cert-sign",
    validateFn: validateCertSignParameters,
  });
};
