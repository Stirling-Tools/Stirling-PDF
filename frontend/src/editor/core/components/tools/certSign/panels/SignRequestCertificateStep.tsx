import {
  useCallback,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Group, Loader, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { isAxiosError } from "axios";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import CertificateTypeSettings from "@editor/components/tools/certSign/CertificateTypeSettings";
import CertificateFormatSettings from "@editor/components/tools/certSign/CertificateFormatSettings";
import CertificateFilesSettings from "@editor/components/tools/certSign/CertificateFilesSettings";
import HardwareCertificateSettings from "@editor/components/tools/certSign/HardwareCertificateSettings";
import {
  GraphicChoice,
  SignatureDetails,
  StampPreview,
} from "@editor/components/tools/certSign/SignatureAppearanceSettings";
import SignaturePlacementSettings from "@editor/components/tools/certSign/SignaturePlacementSettings";
import {
  validateCertSignParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import { useCertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import {
  useCertificateValidation,
  type CertificateValidation,
} from "@editor/hooks/signing/useCertificateValidation";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import type { SignRequestDetail } from "@editor/types/signingSession";

interface SignRequestCertificateStepProps {
  signRequest: SignRequestDetail;
  pdfFile: File;
  /** Kept by the panel so going back to the marks keeps these choices. */
  parameters: CertSignParameters;
  onParametersChange: Dispatch<SetStateAction<CertSignParameters>>;
  onBack: () => void;
  onSign: (
    parameters: CertSignParameters,
    device: HardwareCertificateInfo | null,
  ) => Promise<void>;
}

/** Certificate, stamp and placement for one signer; the owner's choices stay fixed. */
export function SignRequestCertificateStep({
  signRequest,
  pdfFile,
  parameters,
  onParametersChange,
  onBack,
  onSign,
}: SignRequestCertificateStepProps) {
  const { t } = useTranslation();
  const update = useCallback(
    <K extends keyof CertSignParameters>(
      key: K,
      value: CertSignParameters[K],
    ) => onParametersChange((current) => ({ ...current, [key]: value })),
    [onParametersChange],
  );
  const [deviceCertificate, setDeviceCertificate] =
    useState<HardwareCertificateInfo | null>(null);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validation = useCertificateValidation(parameters);
  const placement = useCertSignStampPlacement({
    file: pdfFile,
    parameters,
    onParameterChange: update,
    active: !signing,
    deviceCertificate,
    excludeFields: signRequest.claimedFields,
    uploadedHolder:
      validation.status === "valid" ? validation.subjectName : null,
  });

  const deviceReady =
    parameters.signMode !== "DEVICE" ||
    (deviceCertificate?.alias === parameters.alias &&
      Boolean(deviceCertificate?.certificate));
  const ready =
    validateCertSignParameters(parameters) &&
    deviceReady &&
    (parameters.signMode !== "MANUAL" || validation.status === "valid");

  const sign = async () => {
    setError(null);
    setSigning(true);
    try {
      await onSign(parameters, deviceCertificate);
    } catch (failure) {
      setError(signFailureMessage(failure, t));
    } finally {
      setSigning(false);
    }
  };

  return (
    <Stack gap="lg" className="signing-detail__certificate">
      <Stack gap="sm">
        <Text fw={600}>
          {t(
            "certSign.collab.signRequest.certModal.title",
            "Choose how to sign",
          )}
        </Text>
        <CertificateTypeSettings
          parameters={parameters}
          onParameterChange={update}
          disabled={signing}
          offerPersonal
        />
        {parameters.signMode === "MANUAL" && (
          <>
            <CertificateFormatSettings
              parameters={parameters}
              onParameterChange={update}
              disabled={signing}
            />
            <CertificateFilesSettings
              parameters={parameters}
              onParameterChange={update}
              disabled={signing}
            />
            <ValidationStatus validation={validation} />
          </>
        )}
        {parameters.signMode === "DEVICE" && (
          <HardwareCertificateSettings
            parameters={parameters}
            onParameterChange={update}
            disabled={signing}
            onChosenCertificateChange={setDeviceCertificate}
          />
        )}
        {parameters.signMode === "DEVICE" && (
          <Text size="sm" c="dimmed">
            {t(
              "signingDetail.deviceLater",
              "Once the owner finalizes the other signatures, you sign here with the certificate on your device.",
            )}
          </Text>
        )}
      </Stack>
      <Stack gap="sm">
        <Text fw={600}>
          {t("certSign.appearance.stepTitle", "Signature Appearance")}
        </Text>
        {parameters.showSignature && (
          <>
            <StampPreview preview={placement.preview} />
            <GraphicChoice
              values={parameters}
              onChange={update}
              disabled={signing}
            />
          </>
        )}
        <SignatureDetails
          values={parameters}
          onChange={update}
          disabled={signing}
          keys={
            parameters.showSignature
              ? ["reason", "location", "name"]
              : ["reason", "location"]
          }
        />
        {parameters.showSignature && (
          <SignaturePlacementSettings
            placement={placement}
            parameters={parameters}
            onParameterChange={update}
            disabled={signing}
          />
        )}
      </Stack>
      {error && (
        <Text role="alert" size="sm" c="var(--c-danger)">
          {error}
        </Text>
      )}
      <Group justify="space-between">
        <Button variant="secondary" onClick={onBack} disabled={signing}>
          {t("back", "Back")}
        </Button>
        <Button
          onClick={sign}
          disabled={!ready || signing}
          loading={signing}
          leftSection={<Icon name="shield-check" size={18} />}
        >
          {t("certSign.collab.signRequest.certModal.sign", "Sign Document")}
        </Button>
      </Group>
    </Stack>
  );
}

function ValidationStatus({
  validation,
}: {
  validation: CertificateValidation;
}) {
  const { t } = useTranslation();
  if (validation.status === "validating") {
    return (
      <Group gap="xs" role="status">
        <Loader size="xs" />
        <Text size="sm" c="dimmed">
          {t(
            "certSign.collab.signRequest.certModal.certValidating",
            "Validating certificate...",
          )}
        </Text>
      </Group>
    );
  }
  if (validation.status === "valid") {
    return (
      <Group gap="xs" role="status" wrap="nowrap">
        <Icon
          name="circle-check"
          size={20}
          style={{ color: "var(--c-success)" }}
        />
        <Text size="sm" c="var(--c-success)">
          {t(
            "certSign.collab.signRequest.certModal.certValidUntil",
            "Certificate valid until {{date}}",
            {
              date: validation.notAfter
                ? new Date(validation.notAfter).toLocaleDateString()
                : "-",
            },
          )}
          {validation.subjectName && (
            <PrivateContent>{` · ${validation.subjectName}`}</PrivateContent>
          )}
        </Text>
      </Group>
    );
  }
  if (validation.status === "error") {
    return (
      <Group gap="xs" role="alert" wrap="nowrap">
        <Icon
          name="circle-alert"
          size={20}
          style={{ color: "var(--c-danger)" }}
        />
        <Text size="sm" c="var(--c-danger)">
          {t(
            "certSign.collab.signRequest.certModal.certInvalid",
            "Certificate invalid: {{error}}",
            { error: validation.message },
          )}
        </Text>
      </Group>
    );
  }
  return null;
}

function signFailureMessage(
  failure: unknown,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  const data: unknown = isAxiosError(failure) ? failure.response?.data : null;
  if (data && typeof data === "object" && "detail" in data) {
    if (typeof data.detail === "string") return data.detail;
  }
  if (typeof data === "string") return data;
  return t(
    "signMenu.signFailed",
    "Signing failed. Check your certificate and try again; your placed marks are preserved.",
  );
}
