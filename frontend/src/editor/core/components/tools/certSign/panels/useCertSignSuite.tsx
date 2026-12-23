import { useCallback, useState } from "react";
import { Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { isAxiosError } from "axios";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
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

type StepKey = "certificate" | "password" | "appearance";

interface CertStep {
  key: StepKey;
  title: string;
  /** Ready to move on from. */
  done: boolean;
  summary: string;
  body: React.ReactNode;
}

type OnSign = (
  certData: CertificateSubmitData,
  reason?: string,
  location?: string,
) => Promise<void>;

interface CertSignSuiteOptions {
  disabled?: boolean;
  defaultReason?: string;
  defaultLocation?: string;
  /** Start on an upload with nothing chosen, for when a certificate is optional. */
  startUnchosen?: boolean;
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
  startUnchosen = false,
}: CertSignSuiteOptions) {
  const { t } = useTranslation();
  const { config } = useAppConfig();
  const [parameters, setParameters] = useState<CertSignParameters>(() => ({
    ...defaultParameters,
    signMode:
      config?.serverCertificateEnabled && !startUnchosen ? "AUTO" : "MANUAL",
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

  const [step, setStep] = useState<StepKey>("certificate");
  const upload = parameters.signMode === "MANUAL";
  const certificateChosen = validateCertSignParameters({
    ...parameters,
    showSignature: false,
  });
  const chosenFiles = [
    parameters.p12File,
    parameters.jksFile,
    parameters.privateKeyFile,
    parameters.certFile,
  ]
    .filter((file): file is File => Boolean(file))
    .map((file) => file.name)
    .join(" + ");

  // A chosen file moves straight on to the password.
  const [advancedFor, setAdvancedFor] = useState("");
  if (upload && certificateChosen && chosenFiles !== advancedFor) {
    setAdvancedFor(chosenFiles);
    if (step === "certificate") setStep("password");
  }

  const steps: CertStep[] = [
    {
      key: "certificate",
      title: t("certSign.certTypeStep.stepTitle", "Certificate"),
      done: certificateChosen,
      summary:
        parameters.signMode === "AUTO"
          ? t("certSign.source.server", "Server")
          : parameters.signMode === "DEVICE"
            ? parameters.alias || t("certSign.source.device", "This device")
            : chosenFiles,
      body: (
        <Stack gap="md">
          <CertificateTypeSettings
            parameters={parameters}
            onParameterChange={update}
            disabled={locked}
          />
          {upload && (
            <CertificateFormatSettings
              parameters={parameters}
              onParameterChange={update}
              disabled={locked}
            />
          )}
          {parameters.signMode === "DEVICE" && (
            <HardwareCertificateSettings
              parameters={parameters}
              onParameterChange={update}
              disabled={locked}
            />
          )}
        </Stack>
      ),
    },
    ...(upload
      ? [
          {
            key: "password" as const,
            title: t("signingDetail.certSteps.password", "Password"),
            done: certificateChosen,
            summary: parameters.password
              ? t("signingDetail.certSteps.passwordEntered", "Entered")
              : t("signingDetail.certSteps.noPassword", "No password"),
            body: (
              <CertificateFilesSettings
                parameters={parameters}
                onParameterChange={update}
                disabled={locked}
              />
            ),
          },
        ]
      : []),
    {
      key: "appearance",
      title: t("certSign.appearance.stepTitle", "Signature appearance"),
      done: true,
      summary: parameters.showSignature
        ? t("signingDetail.certSteps.shown", "Shown on the page")
        : t("signingDetail.certSteps.hidden", "Not shown on the page"),
      body: (
        <SignatureAppearanceSettings
          parameters={parameters}
          onParameterChange={update}
          disabled={locked}
        />
      ),
    },
  ];
  const current = Math.max(
    0,
    steps.findIndex((s) => s.key === step),
  );

  const fields = (
    <div className="cert-steps">
      {submitError && (
        <Text role="alert" size="sm" c="var(--c-danger)">
          {submitError}
        </Text>
      )}
      <ol className="cert-steps__list">
        {steps.map((item, index) => {
          const state =
            index === current ? "current" : index < current ? "done" : "next";
          // A later step opens once everything before it is ready.
          const reachable = steps
            .slice(0, index)
            .every((before) => before.done);
          return (
            <li key={item.key} className="cert-steps__step" data-state={state}>
              <div className="cert-steps__head">
                <span className="cert-steps__marker" aria-hidden="true">
                  {state === "done" ? (
                    <Icon name="check" size={12} />
                  ) : (
                    index + 1
                  )}
                </span>
                <span className="cert-steps__title">
                  {item.title}
                  {state === "done" && item.summary && (
                    <small className={privateContentClassName}>
                      {item.summary}
                    </small>
                  )}
                </span>
                {state !== "current" && reachable && (
                  <Button
                    variant="tertiary"
                    size="sm"
                    disabled={locked}
                    onClick={() => setStep(item.key)}
                  >
                    {state === "done"
                      ? t("signingDetail.certSteps.edit", "Edit")
                      : t("signingDetail.certSteps.open", "Open")}
                  </Button>
                )}
              </div>
              {state === "current" && (
                <div className="cert-steps__body">
                  {item.body}
                  {index < steps.length - 1 && (
                    <Button
                      size="sm"
                      disabled={!item.done || locked}
                      onClick={() => setStep(steps[index + 1].key)}
                    >
                      {t("signingDetail.certSteps.continue", "Continue")}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );

  return { fields, canSubmit, signing, submit };
}
