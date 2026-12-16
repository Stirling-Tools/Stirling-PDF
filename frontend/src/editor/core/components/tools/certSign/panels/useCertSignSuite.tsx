import { useCallback, useState } from "react";
import { Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { isAxiosError } from "axios";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import CertificateTypeSettings from "@editor/components/tools/certSign/CertificateTypeSettings";
import CertificateFormatSettings from "@editor/components/tools/certSign/CertificateFormatSettings";
import CertificateFilesSettings from "@editor/components/tools/certSign/CertificateFilesSettings";
import HardwareCertificateSettings from "@editor/components/tools/certSign/HardwareCertificateSettings";
import SignatureAppearanceSettings from "@editor/components/tools/certSign/SignatureAppearanceSettings";
import {
  defaultParameters,
  validateCertSignParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { CertificateSubmitData } from "@editor/components/tools/certSign/modals/CertificateConfigModal";
import type { CertificateType } from "@editor/components/tools/certSign/CertificateSelector";

type OnSign = (
  certData: CertificateSubmitData,
  reason?: string,
  location?: string,
) => Promise<void>;

interface CertSignSuiteOptions {
  disabled?: boolean;
  defaultReason?: string;
  defaultLocation?: string;
}

/**
 * Sign with Certificate's own settings (source, certificate, this device and
 * appearance) for a request panel. Kept apart from the tool's saved settings,
 * since a request is signed once.
 */
export function useCertSignSuite({
  disabled = false,
  defaultReason = "",
  defaultLocation = "",
}: CertSignSuiteOptions) {
  const { t } = useTranslation();
  const { config } = useAppConfig();
  const [parameters, setParameters] = useState<CertSignParameters>(() => ({
    ...defaultParameters,
    signMode: config?.serverCertificateEnabled ? "AUTO" : "MANUAL",
    reason: defaultReason,
    location: defaultLocation,
  }));
  const [signing, setSigning] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const update = useCallback(
    <K extends keyof CertSignParameters>(
      key: K,
      value: CertSignParameters[K],
    ) => setParameters((current) => ({ ...current, [key]: value })),
    [],
  );

  const locked = disabled || signing;
  const canSubmit = validateCertSignParameters(parameters) && !locked;

  const submit = async (onSign: OnSign): Promise<void> => {
    if (!canSubmit) return;
    const upload = parameters.signMode === "MANUAL";
    const certType: CertificateType = upload
      ? "UPLOAD"
      : parameters.signMode === "AUTO"
        ? "SERVER"
        : (parameters.certType as CertificateType);
    setSubmitError(null);
    setSigning(true);
    try {
      await onSign(
        {
          certType,
          uploadFormat: (upload && parameters.certType) || "PKCS12",
          p12File: parameters.p12File ?? null,
          privateKeyFile: parameters.privateKeyFile ?? null,
          certFile: parameters.certFile ?? null,
          jksFile: parameters.jksFile ?? null,
          password: parameters.password,
        } as CertificateSubmitData,
        parameters.reason,
        parameters.location,
      );
    } catch (error) {
      const data: unknown = isAxiosError(error) ? error.response?.data : null;
      setSubmitError(
        typeof data === "string"
          ? data
          : t(
              "signMenu.signFailed",
              "Signing failed. Check your certificate and try again; your placed marks are preserved.",
            ),
      );
    } finally {
      setSigning(false);
    }
  };

  const section = (title: string, content: React.ReactNode) => (
    <section className="signing-detail__cert-step">
      <h4>{title}</h4>
      {content}
    </section>
  );

  const fields = (
    <Stack gap="md">
      {submitError && (
        <Text role="alert" size="sm" c="var(--c-danger)">
          {submitError}
        </Text>
      )}
      {section(
        t("certSign.source.stepTitle", "Certificate source"),
        <CertificateTypeSettings
          parameters={parameters}
          onParameterChange={update}
          disabled={locked}
        />,
      )}
      {parameters.signMode === "MANUAL" &&
        section(
          t("certSign.certTypeStep.stepTitle", "Certificate"),
          <Stack gap="md">
            <CertificateFormatSettings
              parameters={parameters}
              onParameterChange={update}
              disabled={locked}
            />
            <CertificateFilesSettings
              parameters={parameters}
              onParameterChange={update}
              disabled={locked}
            />
          </Stack>,
        )}
      {parameters.signMode === "DEVICE" &&
        section(
          t("certSign.device.stepTitle", "This device"),
          <HardwareCertificateSettings
            parameters={parameters}
            onParameterChange={update}
            disabled={locked}
          />,
        )}
      {section(
        t("certSign.appearance.stepTitle", "Signature appearance"),
        <SignatureAppearanceSettings
          parameters={parameters}
          onParameterChange={update}
          disabled={locked}
        />,
      )}
    </Stack>
  );

  return { fields, canSubmit, signing, submit };
}
