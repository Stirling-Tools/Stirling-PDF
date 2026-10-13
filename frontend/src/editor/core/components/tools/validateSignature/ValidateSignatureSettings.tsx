import { Input, PasswordInput, Stack, Text } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { useTranslation } from "react-i18next";
import FileUploadButton from "@editor/components/shared/FileUploadButton";
import { useFileSelector } from "@editor/contexts/file/fileHooks";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import classes from "@editor/components/tools/validateSignature/ValidateSignatureSettings.module.css";
import { ValidateSignatureParameters } from "@editor/hooks/tools/validateSignature/useValidateSignatureParameters";

interface ValidateSignatureSettingsProps {
  parameters: ValidateSignatureParameters;
  onParameterChange: <K extends keyof ValidateSignatureParameters>(
    parameter: K,
    value: ValidateSignatureParameters[K],
  ) => void;
  disabled?: boolean;
}

const ValidateSignatureSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: ValidateSignatureSettingsProps) => {
  const { t } = useTranslation();
  const certFile = parameters.certFile;
  const hasEncryptedSelection = useFileSelector((s) =>
    s.ui.selectedFileIds.some(
      (id) => s.files.byId[id]?.processedFile?.isEncrypted === true,
    ),
  );

  const handleCertFileChange = (file: File | null) => {
    onParameterChange("certFile", file);
  };

  return (
    <Stack gap="md">
    <Input.Wrapper
      {...infoLabelProps(
        t("validateSignature.selectCustomCert", "Trusted certificate"),
        t(
          "validateSignature.settings.certHint",
          "Upload a trusted X.509 certificate to validate against a custom trust source.",
        ),
      )}
    >
      <Stack gap="xs" mt={4}>
        <div className={classes.certRow}>
          <FileUploadButton
            file={certFile ?? undefined}
            onChange={handleCertFileChange}
            accept=".cer,.crt,.pem,.der"
            disabled={disabled}
            variant="default"
          />
          {certFile && (
            <Button
              variant="secondary"
              px="none"
              className={classes.remove}
              onClick={() => handleCertFileChange(null)}
              disabled={disabled}
              aria-label={t(
                "validateSignature.settings.removeCert",
                "Remove certificate",
              )}
            >
              <Icon name="x" size={16} />
            </Button>
          )}
        </div>
        <Text size="xs" style={{ color: "var(--c-text-muted)" }}>
          {certFile
            ? t(
                "validateSignature.settings.certOnly",
                "Signatures are checked against this certificate only ({{size}} KB).",
                { size: Math.round(certFile.size / 1024) },
              )
            : t(
                "validateSignature.settings.noCert",
                "No trusted certificate. Signatures are checked against the server's trusted certificates.",
              )}
        </Text>
      </Stack>
    </Input.Wrapper>
    {hasEncryptedSelection && (
      <PasswordInput
        label={t("validateSignature.settings.password.label", "PDF password")}
        description={t(
          "validateSignature.settings.password.hint",
          "Sent with the original file so its signatures are checked as signed. Unlocking the PDF first would remove them.",
        )}
        placeholder={t(
          "validateSignature.settings.password.placeholder",
          "Enter the PDF password",
        )}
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

export default ValidateSignatureSettings;
