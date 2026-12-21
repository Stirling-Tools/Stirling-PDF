import { useState } from "react";
import { Collapse, Divider, Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { SignatureValidationSignature } from "@editor/types/validateSignature";
import SignatureStatusBadge from "@editor/components/tools/validateSignature/reportView/SignatureStatusBadge";
import FieldBlock from "@editor/components/tools/validateSignature/reportView/FieldBlock";
import EmbeddedEvidenceList from "@editor/components/tools/validateSignature/reportView/EmbeddedEvidenceList";
import "@editor/components/tools/validateSignature/reportView/styles.css";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import {
  certificationStateText,
  certificationText,
  offlineEvidenceText,
  padesLevelText,
  revocationCheckText,
  validationTimeText,
} from "@editor/hooks/tools/validateSignature/utils/longTermValidation";

const formatDate = (value?: string | null) => {
  if (!value) return "-";
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toLocaleString();
  }
  return value;
};

const SubLine = ({
  children,
  color = "dimmed",
}: {
  children: React.ReactNode;
  color?: string;
}) => (
  <Text component="span" size="xs" display="block" mt={4} c={color}>
    {children}
  </Text>
);

const SectionHeading = ({ children }: { children: React.ReactNode }) => (
  <Text
    fw={600}
    size="sm"
    c="dimmed"
    tt="uppercase"
    style={{ letterSpacing: 0.8 }}
  >
    {children}
  </Text>
);

const SignatureSection = ({
  signature,
  index,
}: {
  signature: SignatureValidationSignature;
  index: number;
}) => {
  const { t } = useTranslation();
  const [showDetails, setShowDetails] = useState(false);

  const signedAt = signature.timestampTime ? (
    <>
      {formatDate(signature.timestampTime)}
      <SubLine>
        {t("validateSignature.time.trusted", "Trusted timestamp from")}{" "}
        <PrivateContent>{signature.timestampAuthority || "-"}</PrivateContent>
      </SubLine>
    </>
  ) : (
    <>
      {formatDate(signature.signatureDate)}
      <SubLine color="var(--c-warning)">
        {t(
          "validateSignature.time.claimed",
          "Signer's own clock, not a trusted timestamp",
        )}
      </SubLine>
    </>
  );

  const certificationState = certificationStateText(signature, t);
  const certificationBroken = signature.certificationViolations.length > 0;

  const summaryFields = [
    FieldBlock(
      t("validateSignature.signer", "Signer"),
      <PrivateContent>{signature.signerName || "-"}</PrivateContent>,
    ),
    FieldBlock(t("validateSignature.time.label", "Signed at"), signedAt),
    FieldBlock(
      t("validateSignature.longTerm.levelLabel", "PAdES level"),
      padesLevelText(signature, t),
    ),
    FieldBlock(
      t("validateSignature.longTerm.offlineLabel", "Offline validation"),
      offlineEvidenceText(signature, t),
    ),
  ];
  if (signature.certifying) {
    summaryFields.push(
      FieldBlock(
        t("validateSignature.longTerm.certificationLabel", "Certification"),
        <>
          {certificationText(signature, t)}
          {certificationState && (
            <SubLine
              color={
                certificationBroken ? "var(--c-danger)" : "var(--c-success)"
              }
            >
              {certificationState}
            </SubLine>
          )}
        </>,
      ),
    );
  }
  if (signature.reason) {
    summaryFields.push(
      FieldBlock(
        t("validateSignature.reason", "Reason"),
        <PrivateContent>{signature.reason}</PrivateContent>,
      ),
    );
  }
  if (signature.location) {
    summaryFields.push(
      FieldBlock(
        t("validateSignature.location", "Location"),
        <PrivateContent>{signature.location}</PrivateContent>,
      ),
    );
  }

  const checkFields = [
    FieldBlock(
      t("validateSignature.time.checkedLabel", "Certificates checked"),
      validationTimeText(signature, t),
    ),
    FieldBlock(
      t("validateSignature.revocation.label", "Online revocation check"),
      revocationCheckText(signature, t),
    ),
  ];

  const certificateFields = [
    FieldBlock(
      t("validateSignature.cert.issuer", "Issuer"),
      <PrivateContent>{signature.issuerDN || "-"}</PrivateContent>,
    ),
    FieldBlock(
      t("validateSignature.cert.subject", "Subject"),
      <PrivateContent>{signature.subjectDN || "-"}</PrivateContent>,
    ),
    FieldBlock(
      t("validateSignature.cert.serialNumber", "Serial Number"),
      <PrivateContent>{signature.serialNumber || "-"}</PrivateContent>,
    ),
    FieldBlock(
      t("validateSignature.cert.validFrom", "Valid From"),
      formatDate(signature.validFrom),
    ),
    FieldBlock(
      t("validateSignature.cert.validUntil", "Valid Until"),
      formatDate(signature.validUntil),
    ),
    FieldBlock(
      t("validateSignature.cert.algorithm", "Algorithm"),
      signature.signatureAlgorithm || "-",
    ),
    FieldBlock(
      t("validateSignature.cert.keySize", "Key Size"),
      signature.keySize != null
        ? `${signature.keySize} ${t("validateSignature.cert.bits", "bits")}`
        : "--",
    ),
    FieldBlock(
      t("validateSignature.cert.version", "Version"),
      signature.version || "-",
    ),
    FieldBlock(
      t("validateSignature.cert.keyUsage", "Key Usage"),
      signature.keyUsages.length > 0 ? signature.keyUsages.join(", ") : "--",
    ),
    FieldBlock(
      t("validateSignature.cert.selfSigned", "Self-Signed"),
      signature.selfSigned ? t("yes", "Yes") : t("no", "No"),
    ),
  ];

  return (
    <Stack gap="md" key={signature.id}>
      <Group justify="space-between" align="center">
        <Group gap="sm">
          <Text fw={700} size="lg">
            {t("validateSignature.signature._value", "Signature")} {index + 1}
          </Text>
          <SignatureStatusBadge signature={signature} />
        </Group>
        {signature.errorMessage && (
          <Text c="var(--c-danger)" size="sm">
            {signature.errorMessage}
          </Text>
        )}
      </Group>

      <div className="grid-container">{summaryFields}</div>

      <Group>
        <Button
          variant="quiet"
          size="sm"
          aria-expanded={showDetails}
          onClick={() => setShowDetails((open) => !open)}
          rightSection={
            <Icon
              name={showDetails ? "chevron-down" : "chevron-right"}
              size={14}
            />
          }
        >
          {showDetails
            ? t("validateSignature.hideDetails", "Hide details")
            : t("validateSignature.showDetails", "Show details")}
        </Button>
      </Group>

      <Collapse in={showDetails}>
        <Stack gap="md">
          <div className="grid-container">{checkFields}</div>
          <EmbeddedEvidenceList signature={signature} />
          {signature.certifying && (
            <Text size="xs" c="dimmed">
              {t(
                "validateSignature.longTerm.certification.scope",
                "Compared with the certified revision: pages, page content, annotations, form fields, signatures and document-level objects. Not compared: XMP metadata, the document information dictionary and form-wide settings.",
              )}
            </Text>
          )}
          <Divider />
          <SectionHeading>
            {t("validateSignature.cert.details", "Certificate Details")}
          </SectionHeading>
          <div className="grid-container">{certificateFields}</div>
        </Stack>
      </Collapse>
    </Stack>
  );
};

export default SignatureSection;
