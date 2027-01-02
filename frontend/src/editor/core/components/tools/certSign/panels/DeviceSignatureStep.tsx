import { useState } from "react";
import { Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { FormField } from "@editor/ui/FormField";
import { Input } from "@editor/ui/Input";
import { Icon } from "@editor/ui/Icon";
import apiClient from "@editor/services/apiClient";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { serverErrorReason } from "@editor/services/errorUtils";
import type { DeviceSigningKey } from "@editor/types/signingSession";

interface DeviceSignatureStepProps {
  sessionId: string;
  deviceKey: DeviceSigningKey;
  onSigned: () => Promise<void>;
}

/**
 * The server stamps this participant's signature, their device signs it locally, and only the
 * resulting signature value goes back to the server.
 */
export function DeviceSignatureStep({
  sessionId,
  deviceKey,
  onSigned,
}: DeviceSignatureStepProps) {
  const { t } = useTranslation();
  const { config } = useAppConfig();
  const [pin, setPin] = useState("");
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onThisDevice = config?.hardwareSigningAvailable ?? false;
  const needsPin = deviceKey.deviceCertType === "PKCS11";

  const sign = async () => {
    setSigning(true);
    setError(null);
    try {
      const base = `/api/v1/security/cert-sign/sign-requests/${sessionId}/device`;
      const prepared = await apiClient.post<Blob>(`${base}/prepare`, null, {
        responseType: "blob",
      });
      const local = new FormData();
      local.append("fileInput", prepared.data, "prepared.pdf");
      local.append("certType", deviceKey.deviceCertType);
      if (deviceKey.alias) local.append("alias", deviceKey.alias);
      if (deviceKey.pkcs11LibraryPath) {
        local.append("pkcs11LibraryPath", deviceKey.pkcs11LibraryPath);
      }
      if (deviceKey.pkcs11Slot != null) {
        local.append("pkcs11Slot", String(deviceKey.pkcs11Slot));
      }
      if (deviceKey.requireToken) local.append("requireToken", "true");
      local.append("expectedCertificateSha256", deviceKey.sha256);
      if (needsPin) local.append("password", pin);
      const signature = await apiClient.post<Blob>(
        "/api/v1/security/cert-sign/hardware/sign-prepared",
        local,
        {
          responseType: "blob",
          endpointName: "cert-sign",
          suppressErrorToast: true,
        },
      );
      const complete = new FormData();
      complete.append("fileInput", prepared.data, "prepared.pdf");
      complete.append("signature", signature.data, "signature.p7s");
      await apiClient.post(`${base}/complete`, complete, {
        suppressErrorToast: true,
      });
      setPin("");
      await onSigned();
    } catch (failure) {
      setError(
        (await serverErrorReason(failure)) ??
          t(
            "signingDetail.deviceSignFailed",
            "Signing on this device failed. Check the certificate is available and try again.",
          ),
      );
    } finally {
      setSigning(false);
    }
  };

  return (
    <Stack gap="sm" className="signing-detail__section">
      <Text fw={600}>
        {t("signingDetail.deviceTitle", "Sign on your device")}
      </Text>
      <Text size="sm" c="dimmed">
        {onThisDevice
          ? t(
              "signingDetail.deviceHint",
              "The owner has finalized the other signatures. Sign with the certificate you chose; your key stays on this device.",
            )
          : t(
              "signingDetail.deviceElsewhere",
              "Open this request in the Stirling desktop app on the computer that holds your certificate to sign it.",
            )}
      </Text>
      {onThisDevice && needsPin && (
        <FormField label={t("certSign.hardware.pin", "PIN")}>
          <Input
            type="password"
            value={pin}
            onChange={(event) => setPin(event.currentTarget.value)}
            disabled={signing}
            autoComplete="off"
          />
        </FormField>
      )}
      {error && (
        <Text role="alert" size="sm" c="var(--c-danger)">
          {error}
        </Text>
      )}
      {onThisDevice && (
        <Button
          onClick={sign}
          loading={signing}
          disabled={signing || (needsPin && !pin)}
          leftSection={<Icon name="shield-check" size={18} />}
          fullWidth
        >
          {t("signingDetail.deviceSign", "Sign on this device")}
        </Button>
      )}
    </Stack>
  );
}
