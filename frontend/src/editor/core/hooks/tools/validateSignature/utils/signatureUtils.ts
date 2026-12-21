import type {
  CertificationViolation,
  EmbeddedRevocationEvidence,
  PadesLevel,
  SignatureValidationBackendResult,
  SignatureValidationSignature,
} from "@editor/types/validateSignature";
import type { StirlingFile } from "@editor/types/fileContext";

export const RESULT_JSON_FILENAME = "signature-validation.json";
export const CSV_FILENAME = "signature-validation.csv";
export const REPORT_PDF_FILENAME = "signature-validation-report.pdf";

export const coerceString = (
  value: string | number | null | undefined,
): string => {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value);
};

export const coerceNumber = (
  value: number | string | null | undefined,
): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = parseInt(value, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
};

export const escapeCsvValue = (raw: string): string => {
  let value = raw ?? "";
  value = value.replace(/\r?\n|\r/g, " ");
  if (value.includes('"')) {
    value = value.replace(/"/g, '""');
  }
  if (value.includes(",") || value.includes('"') || value.includes(";")) {
    value = `"${value}"`;
  }
  return value;
};

export const booleanToString = (value: boolean | null | undefined): string => {
  if (value === null || value === undefined) {
    return "";
  }
  return value ? "true" : "false";
};

export const keyUsagesToString = (keyUsages: string[] | undefined): string => {
  if (!keyUsages || keyUsages.length === 0) {
    return "";
  }
  return keyUsages.join("; ");
};

const PADES_LEVELS: readonly PadesLevel[] = ["B-B", "B-T", "B-LT", "B-LTA"];

const CERTIFICATION_VIOLATIONS: readonly CertificationViolation[] = [
  "pages",
  "page-content",
  "annotations",
  "form-fields",
  "signatures",
  "document",
];

const toPadesLevel = (value: string | null | undefined): PadesLevel | null =>
  PADES_LEVELS.find((level) => level === value) ?? null;

const toCertificationLevel = (
  value: number | null | undefined,
): 1 | 2 | 3 | null =>
  value === 1 || value === 2 || value === 3 ? value : null;

const toViolations = (
  values: string[] | null | undefined,
): CertificationViolation[] =>
  (values ?? []).flatMap((value) => {
    const known = CERTIFICATION_VIOLATIONS.find((v) => v === value);
    return known ? [known] : [];
  });

const toEvidence = (
  values: EmbeddedRevocationEvidence[] | null | undefined,
): EmbeddedRevocationEvidence[] =>
  Array.isArray(values)
    ? values.map((entry) => ({
        subjectDN: coerceString(entry.subjectDN),
        role: entry.role,
        status: entry.status,
      }))
    : [];

export const normalizeBackendResult = (
  item: SignatureValidationBackendResult,
  stirlingFile: StirlingFile,
  index: number,
): SignatureValidationSignature => ({
  id: `${stirlingFile.fileId}-${index}`,
  valid: Boolean(item.valid),
  chainValid: Boolean(item.chainValid),
  trustValid: Boolean(item.trustValid),
  notExpired: Boolean(item.notExpired),
  // Default to covered when the backend omits it (older payloads) to avoid false alarms.
  coversEntireDocument: item.coversEntireDocument !== false,
  revocationChecked:
    item.revocationChecked === null || item.revocationChecked === undefined
      ? null
      : Boolean(item.revocationChecked),
  revocationStatus: item.revocationStatus
    ? coerceString(item.revocationStatus)
    : null,
  validationTimeSource: item.validationTimeSource
    ? coerceString(item.validationTimeSource)
    : null,
  signerName: coerceString(item.signerName),
  signatureDate: coerceString(item.signatureDate),
  reason: coerceString(item.reason),
  location: coerceString(item.location),
  issuerDN: coerceString(item.issuerDN),
  subjectDN: coerceString(item.subjectDN),
  serialNumber: coerceString(item.serialNumber),
  validFrom: coerceString(item.validFrom),
  validUntil: coerceString(item.validUntil),
  signatureAlgorithm: coerceString(item.signatureAlgorithm),
  keySize: coerceNumber(item.keySize),
  version: coerceString(item.version),
  keyUsages: Array.isArray(item.keyUsages)
    ? item.keyUsages.filter(Boolean).map(coerceString)
    : [],
  selfSigned: Boolean(item.selfSigned),
  errorMessage: item.errorMessage ? coerceString(item.errorMessage) : null,
  padesLevel: toPadesLevel(item.padesLevel),
  certifying: Boolean(item.certifying),
  certificationLevel: toCertificationLevel(item.certificationLevel),
  certificationViolations: toViolations(item.certificationViolations),
  dssPresent: Boolean(item.dssPresent),
  offlineEvidenceComplete: Boolean(item.offlineEvidenceComplete),
  offlineEvidence: toEvidence(item.offlineEvidence),
  timestampAuthority: item.timestampAuthority
    ? coerceString(item.timestampAuthority)
    : null,
  timestampTime: item.timestampTime ? coerceString(item.timestampTime) : null,
});
