import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Stack } from "@mantine/core";
import { createToolFlow } from "@editor/components/tools/shared/createToolFlow";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import CertificateTypeSettings from "@editor/components/tools/certSign/CertificateTypeSettings";
import CertificateFormatSettings from "@editor/components/tools/certSign/CertificateFormatSettings";
import CertificateFilesSettings from "@editor/components/tools/certSign/CertificateFilesSettings";
import HardwareCertificateSettings from "@editor/components/tools/certSign/HardwareCertificateSettings";
import SignatureAppearanceSettings from "@editor/components/tools/certSign/SignatureAppearanceSettings";
import SignaturePlacementSettings from "@editor/components/tools/certSign/SignaturePlacementSettings";
import { useCertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import { useCertSignOperation } from "@editor/hooks/tools/certSign/useCertSignOperation";
import { useCertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import { useCertificateTypeTips } from "@editor/components/tooltips/useCertificateTypeTips";
import { useSignatureAppearanceTips } from "@editor/components/tooltips/useSignatureAppearanceTips";
import { useSignModeTips } from "@editor/components/tooltips/useSignModeTips";
import { useBaseTool } from "@editor/hooks/tools/shared/useBaseTool";
import { BaseToolProps, ToolComponent } from "@editor/types/tool";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

const CertSign = (props: BaseToolProps) => {
  const { t } = useTranslation();

  const base = useBaseTool(
    "certSign",
    useCertSignParameters,
    useCertSignOperation,
    props,
  );

  const { config } = useAppConfig();
  // "Upload" is always available; the source chooser is only meaningful when a
  // server certificate or a hardware token gives the user an actual alternative.
  const hasCertSourceChoice =
    (config?.serverCertificateEnabled ?? false) ||
    (config?.hardwareSigningAvailable ?? false);

  // With Upload as the only source, keep signMode on MANUAL even if a saved
  // automation set AUTO/DEVICE, so the hidden source step can't strand the flow.
  useEffect(() => {
    if (!hasCertSourceChoice && base.params.parameters.signMode !== "MANUAL") {
      base.params.updateParameter("signMode", "MANUAL");
    }
  }, [
    hasCertSourceChoice,
    base.params.parameters.signMode,
    base.params.updateParameter,
  ]);

  const singleFile =
    base.selectedFiles.length === 1 ? base.selectedFiles[0] : null;
  const signingFileId = singleFile?.fileId ?? null;
  const placedFor = useRef(signingFileId);
  useEffect(() => {
    if (placedFor.current === signingFileId) return;
    placedFor.current = signingFileId;
    if (base.hasResults) return;
    const { fieldName, stampBox } = base.params.parameters;
    if (fieldName) base.params.updateParameter("fieldName", undefined);
    if (stampBox) base.params.updateParameter("stampBox", undefined);
  }, [signingFileId, base.hasResults, base.params]);

  const [deviceCertificate, setDeviceCertificate] =
    useState<HardwareCertificateInfo | null>(null);
  const stampPlacement = useCertSignStampPlacement({
    file: singleFile,
    parameters: base.params.parameters,
    onParameterChange: base.params.updateParameter,
    active: !base.hasResults,
    deviceCertificate,
  });

  const certTypeTips = useCertificateTypeTips();
  const appearanceTips = useSignatureAppearanceTips();
  const signModeTips = useSignModeTips();

  // Check if certificate files are configured for appearance step
  const areCertFilesConfigured = () => {
    const params = base.params.parameters;

    // Auto mode (server certificate) - always configured
    if (params.signMode === "AUTO") {
      return true;
    }

    // Manual mode - check for required files based on cert type
    switch (params.certType) {
      case "PEM":
        return !!(params.privateKeyFile && params.certFile);
      case "PKCS12":
      case "PFX":
        return !!params.p12File;
      case "JKS":
        return !!params.jksFile;
      case "WINDOWS_STORE":
      case "MACOS_KEYCHAIN":
        return !!params.alias;
      case "PKCS11":
        return !!(params.pkcs11LibraryPath && params.alias);
      default:
        return false;
    }
  };

  const certificateReady = areCertFilesConfigured();
  const appearanceCollapsed = base.settingsCollapsed || !certificateReady;
  // Stays open after the upload so the optional password can follow it, and
  // closes once the user moves on to the appearance step.
  const [certificateStepOpen, setCertificateStepOpen] = useState(true);
  const [wasReady, setWasReady] = useState(certificateReady);
  if (wasReady !== certificateReady) {
    setWasReady(certificateReady);
    if (!certificateReady) setCertificateStepOpen(true);
  }

  return createToolFlow({
    forceStepNumbers: true,
    files: {
      selectedFiles: base.selectedFiles,
      isCollapsed: base.hasResults,
    },
    steps: [
      {
        title: t("certSign.source.stepTitle", "Certificate source"),
        isVisible: hasCertSourceChoice,
        isCollapsed: base.settingsCollapsed,
        onCollapsedClick: base.settingsCollapsed
          ? base.handleSettingsReset
          : undefined,
        tooltip: signModeTips,
        content: (
          <CertificateTypeSettings
            parameters={base.params.parameters}
            onParameterChange={base.params.updateParameter}
            disabled={base.endpointLoading}
          />
        ),
      },
      ...(base.params.parameters.signMode === "MANUAL"
        ? [
            {
              title: t("certSign.certTypeStep.stepTitle", "Certificate"),
              isCollapsed: base.settingsCollapsed || !certificateStepOpen,
              onCollapsedClick: base.settingsCollapsed
                ? base.handleSettingsReset
                : certificateReady
                  ? () => setCertificateStepOpen((open) => !open)
                  : undefined,
              tooltip: certTypeTips,
              content: (
                <Stack gap="md">
                  <CertificateFormatSettings
                    parameters={base.params.parameters}
                    onParameterChange={base.params.updateParameter}
                    disabled={base.endpointLoading}
                  />
                  <CertificateFilesSettings
                    parameters={base.params.parameters}
                    onParameterChange={base.params.updateParameter}
                    disabled={base.endpointLoading}
                  />
                </Stack>
              ),
            },
          ]
        : []),
      ...(base.params.parameters.signMode === "DEVICE"
        ? [
            {
              title: t("certSign.device.stepTitle", "This device"),
              isCollapsed: base.settingsCollapsed,
              onCollapsedClick: base.settingsCollapsed
                ? base.handleSettingsReset
                : undefined,
              content: (
                <HardwareCertificateSettings
                  parameters={base.params.parameters}
                  onParameterChange={base.params.updateParameter}
                  disabled={base.endpointLoading}
                  onChosenCertificateChange={setDeviceCertificate}
                />
              ),
            },
          ]
        : []),
      {
        title: t("certSign.appearance.stepTitle", "Signature appearance"),
        isCollapsed: appearanceCollapsed,
        onCollapsedClick: appearanceCollapsed
          ? base.handleSettingsReset
          : undefined,
        tooltip: appearanceTips,
        content: (
          <SignatureAppearanceSettings
            parameters={base.params.parameters}
            onParameterChange={base.params.updateParameter}
            disabled={base.endpointLoading}
            preview={stampPlacement.preview}
            onStarted={() => setCertificateStepOpen(false)}
          />
        ),
      },
      {
        title: t(
          "certSign.appearance.placement.stepTitle",
          "Signature placement",
        ),
        isVisible: base.params.parameters.showSignature,
        isCollapsed: appearanceCollapsed,
        onCollapsedClick: appearanceCollapsed
          ? base.handleSettingsReset
          : undefined,
        content: (
          <SignaturePlacementSettings
            parameters={base.params.parameters}
            onParameterChange={base.params.updateParameter}
            disabled={base.endpointLoading}
            placement={singleFile ? stampPlacement : undefined}
            file={singleFile}
          />
        ),
      },
    ],
    executeButton: {
      text: t("certSign.sign.submit", "Sign PDF"),
      isVisible: !base.hasResults,
      loadingText: t("loading"),
      onClick: base.handleExecute,
      endpointEnabled: base.endpointEnabled,
      paramsValid:
        base.params.validateParameters() &&
        (base.params.parameters.signMode !== "AUTO" ||
          !!base.params.parameters.expectedCertificateSha256),
    },
    review: {
      isVisible: base.hasResults,
      operation: base.operation,
      title: t("certSign.sign.results", "Signed PDF"),
      onFileClick: base.handleThumbnailClick,
      onUndo: base.handleUndo,
    },
  });
};

// Static method to get the operation hook for automation
CertSign.tool = () => useCertSignOperation;

export default CertSign as ToolComponent;
