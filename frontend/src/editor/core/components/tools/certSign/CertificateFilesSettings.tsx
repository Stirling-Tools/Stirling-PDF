import { Stack, Text, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface CertificateFilesSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
}

const CertificateFilesSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: CertificateFilesSettingsProps) => {
  const { t } = useTranslation();

  return (
    <Stack gap="md">
      {parameters.signMode === "AUTO" && (
        <Text c="dimmed" size="sm">
          {t(
            "certSign.serverCertMessage",
            "Using server certificate - no files or password required",
          )}
        </Text>
      )}

      {/* Password - only show when files are uploaded */}
      {parameters.certType &&
        ((parameters.certType === "PEM" &&
          parameters.privateKeyFile &&
          parameters.certFile) ||
          (parameters.certType === "PKCS12" && parameters.p12File) ||
          (parameters.certType === "PFX" && parameters.p12File) ||
          (parameters.certType === "JKS" && parameters.jksFile)) && (
          <TextInput
            className={privateContentClassName}
            label={t("certSign.password", "Certificate Password")}
            placeholder={t(
              "certSign.passwordOptional",
              "Leave empty if no password",
            )}
            type="password"
            value={parameters.password}
            onChange={(event) =>
              onParameterChange("password", event.currentTarget.value)
            }
            disabled={disabled}
          />
        )}
    </Stack>
  );
};

export default CertificateFilesSettings;
