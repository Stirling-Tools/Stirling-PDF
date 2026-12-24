import React from "react";
import { Badge, Group, Stack, Text, Divider } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type {
  SignatureValidationReportData,
  SignatureValidationReportEntry,
} from "@editor/types/validateSignature";
import "@editor/components/tools/validateSignature/reportView/styles.css";
import ThumbnailPreview from "@editor/components/tools/validateSignature/reportView/ThumbnailPreview";
import FileSummaryHeader from "@editor/components/tools/validateSignature/reportView/FileSummaryHeader";
import SignatureSection from "@editor/components/tools/validateSignature/reportView/SignatureSection";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface ValidateSignatureReportViewProps {
  data: SignatureValidationReportData;
}

const NoSignatureSection = ({
  message,
  label,
}: {
  message: string;
  label: string;
}) => (
  <Stack
    align="center"
    justify="center"
    gap="xs"
    py="xl"
    style={{ width: "100%" }}
  >
    <Badge
      color="gray"
      variant="light"
      size="lg"
      style={{ textTransform: "uppercase" }}
    >
      {label}
    </Badge>
    <Text size="sm" c="dimmed" style={{ textAlign: "center" }}>
      {message}
    </Text>
  </Stack>
);

const ReportHeader = ({ generatedAt }: { generatedAt: number }) => {
  const { t } = useTranslation();
  return (
    <Stack gap="xs" align="center">
      <Text size="lg" fw={700}>
        {t("validateSignature.report.title", "Signature Validation Report")}
      </Text>
      <Text size="sm" c="dimmed">
        {t("validateSignature.report.generatedAt", "Generated")}{" "}
        {new Date(generatedAt).toLocaleString()}
      </Text>
    </Stack>
  );
};

const FileSummary = ({ entry }: { entry: SignatureValidationReportEntry }) => {
  const { t } = useTranslation();
  return (
    <>
      <Group align="flex-start" gap="lg">
        <ThumbnailPreview
          thumbnailUrl={entry.thumbnailUrl}
          fileName={entry.fileName}
        />
        <Stack gap="sm" style={{ flex: 1 }}>
          <div>
            <Text
              fw={700}
              size="xl"
              style={{ lineHeight: 1.1 }}
              className={privateContentClassName}
            >
              {entry.fileName}
            </Text>
            <Text size="sm" c="dimmed">
              {t("validateSignature.report.entryLabel", "Signature Summary")}
            </Text>
          </div>

          <FileSummaryHeader
            fileSize={entry.fileSize}
            createdAt={entry.createdAtLabel ?? null}
            totalSignatures={entry.signatures.length}
            lastSignatureDate={entry.signatures[0]?.signatureDate}
          />
        </Stack>
      </Group>

      <Divider />
    </>
  );
};

const FileSignatures = ({
  entry,
}: {
  entry: SignatureValidationReportEntry;
}) => {
  const { t } = useTranslation();
  if (entry.error) {
    return (
      <NoSignatureSection
        message={entry.error}
        label={t("validateSignature.status.invalid", "Invalid")}
      />
    );
  }
  if (entry.signatures.length === 0) {
    return (
      <NoSignatureSection
        message={t(
          "validateSignature.noSignatures",
          "No digital signatures found in this document",
        )}
        label={t("validateSignature.noSignaturesShort", "No signatures")}
      />
    );
  }
  return entry.signatures.map((signature, index) => (
    <React.Fragment key={signature.id}>
      {index > 0 && <Divider />}
      <SignatureSection signature={signature} index={index} />
    </React.Fragment>
  ));
};

const ValidateSignatureReportView: React.FC<
  ValidateSignatureReportViewProps
> = ({ data }) => (
  <div className="report-container">
    <Stack gap="xl" align="center">
      <ReportHeader generatedAt={data.generatedAt} />

      {data.entries.map((entry) => (
        <div
          key={entry.fileId}
          className="simulated-page simulated-page--fit-content"
        >
          <Stack gap="lg">
            <FileSummary entry={entry} />
            <FileSignatures entry={entry} />
          </Stack>
        </div>
      ))}
    </Stack>
  </div>
);

export default ValidateSignatureReportView;
