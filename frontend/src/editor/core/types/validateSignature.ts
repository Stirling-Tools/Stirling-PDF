export type PadesLevel = "B-B" | "B-T" | "B-LT" | "B-LTA";

export type CertificationViolation =
  | "pages"
  | "page-content"
  | "annotations"
  | "form-fields"
  | "signatures"
  | "document";

export type EmbeddedEvidenceStatus =
  | "ocsp"
  | "crl"
  | "revoked"
  | "self-signed"
  | "missing"
  | "issuer-missing";

export type EmbeddedEvidenceRole = "signer" | "ca" | "timestamp" | "responder";

export interface EmbeddedRevocationEvidence {
  subjectDN: string;
  role: EmbeddedEvidenceRole;
  status: EmbeddedEvidenceStatus;
}

export interface SignatureValidationBackendResult {
  valid: boolean;
  chainValid: boolean;
  trustValid: boolean;
  chainValidationError?: string | null;
  certPathLength?: number | null;
  notExpired: boolean;
  coversEntireDocument?: boolean | null; // false = content appended after signing
  revocationChecked?: boolean | null;
  revocationStatus?: string | null; // "not-checked" | "good" | "revoked" | "soft-fail" | "unknown"
  validationTimeSource?: string | null; // "current" | "signing-time" | "timestamp" | "document-timestamp"
  signerName?: string | null;
  signatureDate?: string | null;
  reason?: string | null;
  location?: string | null;
  issuerDN?: string | null;
  subjectDN?: string | null;
  serialNumber?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
  signatureAlgorithm?: string | null;
  keySize?: number | string | null;
  version?: string | number | null;
  keyUsages?: string[] | null;
  selfSigned?: boolean | null;
  errorMessage?: string | null;
  padesLevel?: string | null;
  certifying?: boolean | null;
  certificationLevel?: number | null;
  certificationViolations?: string[] | null;
  dssPresent?: boolean | null;
  offlineEvidenceComplete?: boolean | null;
  offlineEvidence?: EmbeddedRevocationEvidence[] | null;
  timestampAuthority?: string | null;
  timestampTime?: string | null;
}

export interface SignatureValidationSignature {
  id: string;
  valid: boolean;
  chainValid: boolean;
  trustValid: boolean;
  chainValidationError?: string | null;
  certPathLength?: number | null;
  notExpired: boolean;
  coversEntireDocument?: boolean | null; // false = content appended after signing
  revocationChecked?: boolean | null;
  revocationStatus?: string | null; // "not-checked" | "good" | "revoked" | "soft-fail" | "unknown"
  validationTimeSource?: string | null; // "current" | "signing-time" | "timestamp" | "document-timestamp"
  signerName: string;
  signatureDate: string;
  reason: string;
  location: string;
  issuerDN: string;
  subjectDN: string;
  serialNumber: string;
  validFrom: string;
  validUntil: string;
  signatureAlgorithm: string;
  keySize: number | null;
  version: string;
  keyUsages: string[];
  selfSigned: boolean;
  errorMessage: string | null;
  /** Null for a document timestamp, or a signature that is not PAdES. */
  padesLevel: PadesLevel | null;
  certifying: boolean;
  /** DocMDP permissions: 1 no changes, 2 form filling and signing, 3 also annotations. */
  certificationLevel: 1 | 2 | 3 | null;
  certificationViolations: CertificationViolation[];
  dssPresent: boolean;
  offlineEvidenceComplete: boolean;
  offlineEvidence: EmbeddedRevocationEvidence[];
  /** Common name of the TSA behind a verified signature or document timestamp. */
  timestampAuthority: string | null;
  /** The TSA's time, ISO-8601; unlike signatureDate, not the signer's own claim. */
  timestampTime: string | null;
}

export interface SignatureValidationFileResult {
  fileId: string;
  fileName: string;
  signatures: SignatureValidationSignature[];
  error?: string | null;
  fileSize?: number | null;
  lastModified?: number | null;
}

export interface SignatureValidationReportEntry extends SignatureValidationFileResult {
  thumbnailUrl?: string | null;
  fileSize?: number | null;
  lastModified?: number | null;
  createdAtLabel?: string | null;
  summaryGeneratedAt?: number | null;
  statusText?: string | null;
}

export interface SignatureValidationReportData {
  generatedAt: number;
  entries: SignatureValidationReportEntry[];
}
