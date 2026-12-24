import type { TFunction } from "i18next";
import type {
  CertificationViolation,
  EmbeddedEvidenceRole,
  EmbeddedEvidenceStatus,
  SignatureValidationSignature,
} from "@editor/types/validateSignature";

export type EvidenceTone = "good" | "bad" | "missing" | "neutral";

export const padesLevelText = (
  signature: SignatureValidationSignature,
  t: TFunction<"translation">,
): string => {
  switch (signature.padesLevel) {
    case "B-B":
      return t(
        "validateSignature.longTerm.level.bb",
        "B-B: signed, no trusted timestamp",
      );
    case "B-T":
      return t(
        "validateSignature.longTerm.level.bt",
        "B-T: signed with a trusted timestamp",
      );
    case "B-LT":
      return t(
        "validateSignature.longTerm.level.blt",
        "B-LT: B-T plus revocation data",
      );
    case "B-LTA":
      return t(
        "validateSignature.longTerm.level.blta",
        "B-LTA: B-LT plus archive timestamp",
      );
    default:
      return signature.validationTimeSource === "document-timestamp"
        ? t(
            "validateSignature.longTerm.level.documentTimestamp",
            "Document timestamp",
          )
        : t(
            "validateSignature.longTerm.level.notPades",
            "Not a PAdES signature",
          );
  }
};

export const certificationText = (
  signature: SignatureValidationSignature,
  t: TFunction<"translation">,
): string => {
  if (!signature.certifying) {
    return t(
      "validateSignature.longTerm.certification.none",
      "Not a certification signature",
    );
  }
  switch (signature.certificationLevel) {
    case 1:
      return t(
        "validateSignature.longTerm.certification.noChanges",
        "Certified: no changes allowed",
      );
    case 3:
      return t(
        "validateSignature.longTerm.certification.annotations",
        "Certified: filling, signing, comments allowed",
      );
    default:
      return t(
        "validateSignature.longTerm.certification.formFilling",
        "Certified: form filling and signing allowed",
      );
  }
};

const violationText = (
  violation: CertificationViolation,
  t: TFunction<"translation">,
): string => {
  switch (violation) {
    case "pages":
      return t(
        "validateSignature.longTerm.violation.pages",
        "pages added or removed",
      );
    case "page-content":
      return t(
        "validateSignature.longTerm.violation.pageContent",
        "page content changed",
      );
    case "annotations":
      return t(
        "validateSignature.longTerm.violation.annotations",
        "comments or other annotations changed",
      );
    case "form-fields":
      return t(
        "validateSignature.longTerm.violation.formFields",
        "form fields added, removed or filled",
      );
    case "signatures":
      return t(
        "validateSignature.longTerm.violation.signatures",
        "signatures added",
      );
    case "document":
      return t(
        "validateSignature.longTerm.violation.document",
        "document-level objects changed",
      );
  }
};

/** Null when the signature does not certify the document. */
export const certificationStateText = (
  signature: SignatureValidationSignature,
  t: TFunction<"translation">,
): string | null => {
  if (!signature.certifying) return null;
  if (signature.certificationViolations.length === 0) {
    return t(
      "validateSignature.longTerm.certification.intact",
      "Later changes stay within these permissions",
    );
  }
  return t(
    "validateSignature.longTerm.certification.broken",
    "Broken by later changes: {{changes}}",
    {
      changes: signature.certificationViolations
        .map((violation) => violationText(violation, t))
        .join(", "),
    },
  );
};

export const offlineEvidenceText = (
  signature: SignatureValidationSignature,
  t: TFunction<"translation">,
): string => {
  if (signature.offlineEvidenceComplete) {
    return t(
      "validateSignature.longTerm.offline.complete",
      "Yes, all revocation data is embedded",
    );
  }
  if (signature.dssPresent) {
    return t(
      "validateSignature.longTerm.offline.partial",
      "Partly: some revocation data missing",
    );
  }
  return t(
    "validateSignature.longTerm.offline.none",
    "No: revocation needs the CA online",
  );
};

/** The level and whether the file can be checked offline, as one line for the report summary. */
export const longTermSummaryText = (
  signature: SignatureValidationSignature,
  t: TFunction<"translation">,
): string => {
  const level =
    signature.padesLevel ??
    (signature.validationTimeSource === "document-timestamp"
      ? t(
          "validateSignature.longTerm.level.documentTimestamp",
          "Document timestamp",
        )
      : t("validateSignature.longTerm.level.notPadesShort", "Not PAdES"));
  if (signature.offlineEvidenceComplete) {
    return t("validateSignature.longTerm.summary.complete", {
      level,
      defaultValue: "{{level}}, can be checked offline",
    });
  }
  if (signature.dssPresent) {
    return t("validateSignature.longTerm.summary.partial", {
      level,
      defaultValue: "{{level}}, some revocation data is missing",
    });
  }
  return t("validateSignature.longTerm.summary.none", {
    level,
    defaultValue: "{{level}}, needs the CA online",
  });
};

export const evidenceTone = (status: EmbeddedEvidenceStatus): EvidenceTone => {
  switch (status) {
    case "ocsp":
    case "crl":
      return "good";
    case "revoked":
      return "bad";
    case "self-signed":
      return "neutral";
    default:
      return "missing";
  }
};

export const evidenceStatusText = (
  status: EmbeddedEvidenceStatus,
  t: TFunction<"translation">,
): string => {
  switch (status) {
    case "ocsp":
      return t(
        "validateSignature.longTerm.evidence.ocsp",
        "OCSP response embedded",
      );
    case "crl":
      return t("validateSignature.longTerm.evidence.crl", "CRL embedded");
    case "revoked":
      return t(
        "validateSignature.longTerm.evidence.revoked",
        "Embedded data shows it revoked",
      );
    case "self-signed":
      return t(
        "validateSignature.longTerm.evidence.selfSigned",
        "Root certificate, needs no revocation data",
      );
    case "issuer-missing":
      return t(
        "validateSignature.longTerm.evidence.issuerMissing",
        "Issuing certificate not embedded",
      );
    case "missing":
      return t(
        "validateSignature.longTerm.evidence.missing",
        "No revocation data embedded",
      );
  }
};

export const evidenceRoleText = (
  role: EmbeddedEvidenceRole,
  t: TFunction<"translation">,
): string => {
  switch (role) {
    case "signer":
      return t("validateSignature.longTerm.role.signer", "Signer");
    case "ca":
      return t("validateSignature.longTerm.role.ca", "Certificate authority");
    case "timestamp":
      return t(
        "validateSignature.longTerm.role.timestamp",
        "Timestamp authority",
      );
    case "responder":
      return t("validateSignature.longTerm.role.responder", "OCSP responder");
  }
};

export const validationTimeText = (
  signature: SignatureValidationSignature,
  t: TFunction<"translation">,
): string => {
  switch (signature.validationTimeSource) {
    case "timestamp":
      return t(
        "validateSignature.time.source.timestamp",
        "At the signature timestamp",
      );
    case "document-timestamp":
      return t(
        "validateSignature.time.source.documentTimestamp",
        "At the document timestamp",
      );
    case "signing-time":
      return t(
        "validateSignature.time.source.signingTime",
        "At the signing time the signer claimed",
      );
    default:
      return t(
        "validateSignature.time.source.current",
        "Now, as there is no trusted signing time",
      );
  }
};

export const revocationCheckText = (
  signature: SignatureValidationSignature,
  t: TFunction<"translation">,
): string => {
  switch (signature.revocationStatus) {
    case "good":
      return t("validateSignature.revocation.good", "Not revoked");
    case "revoked":
      return t("validateSignature.revocation.revoked", "Revoked");
    case "soft-fail":
      return t(
        "validateSignature.revocation.softFail",
        "Could not reach the revocation service",
      );
    case "not-checked":
      return t("validateSignature.revocation.notChecked", "Not checked");
    default:
      return t("validateSignature.revocation.unknown", "Unknown");
  }
};
