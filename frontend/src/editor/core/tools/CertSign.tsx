import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  loadLastSignMode,
  loadRecentSigners,
  rememberSigner,
  rememberSignMode,
  signerFromCert,
} from "@editor/services/recentSignerStore";
import { digitalIdName } from "@editor/components/tools/certSign/deviceCertificates";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";

type SettingsStep =
  | "source"
  | "certificate"
  | "device"
  | "appearance"
  | "placement";

function scrollingAncestor(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

const CertSign = (props: BaseToolProps) => {
  const { t } = useTranslation();

  const base = useBaseTool(
    "certSign",
    useCertSignParameters,
    useCertSignOperation,
    props,
  );

  const { config, configFromServer, loading: configLoading } = useAppConfig();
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

  // Reopen on the source last signed with, so a returning device signer lands on their card.
  // Applied once files arrive: useBaseTool resets every parameter on the first file.
  const startingSourceApplied = useRef(false);
  const hardwareAvailable = config?.hardwareSigningAvailable ?? false;
  const hasSelectedFiles = base.selectedFiles.length > 0;
  useEffect(() => {
    if (!hasSelectedFiles) {
      startingSourceApplied.current = false;
      return;
    }
    // A stand-in config says hardware is unavailable; deciding on it would lose the user's source.
    if (startingSourceApplied.current || configLoading || !configFromServer) {
      return;
    }
    startingSourceApplied.current = true;
    const { signMode, certType } = base.params.parameters;
    const lastSigner = loadRecentSigners()[0];
    if (
      hardwareAvailable &&
      lastSigner &&
      loadLastSignMode() === "DEVICE" &&
      signMode === "MANUAL" &&
      certType === ""
    ) {
      base.params.updateParameter("signMode", "DEVICE");
      base.params.updateParameter("certType", lastSigner.source);
    }
  }, [
    hasSelectedFiles,
    configLoading,
    configFromServer,
    hardwareAvailable,
    base.params,
  ]);

  const [deviceCertificate, setDeviceCertificate] =
    useState<HardwareCertificateInfo | null>(null);

  // Remembered only after a signature succeeds, so an ID that never signed is never offered
  // back. The PIN is never part of it.
  const recordedResult = useRef(false);
  useEffect(() => {
    if (!base.hasResults) {
      recordedResult.current = false;
      return;
    }
    if (recordedResult.current) return;
    recordedResult.current = true;
    const params = base.params.parameters;
    rememberSignMode(params.signMode);
    if (params.signMode === "DEVICE" && deviceCertificate) {
      const signer = signerFromCert(
        deviceCertificate,
        digitalIdName(deviceCertificate),
        {
          pkcs11LibraryPath: params.pkcs11LibraryPath,
          pkcs11Slot: params.pkcs11Slot,
        },
      );
      if (signer) rememberSigner(signer);
    }
  }, [base.hasResults, base.params.parameters, deviceCertificate]);
  // No signature tile starts chosen: until one is picked the stamp is drawn with
  // its details only and Sign stays disabled, so nothing unchosen is signed.
  const [signaturePicked, setSignaturePicked] = useState(false);
  const { parameters } = base.params;
  const stampParameters = useMemo<CertSignParameters>(
    () =>
      signaturePicked ? parameters : { ...parameters, stampGraphic: "NONE" },
    [signaturePicked, parameters],
  );
  const signatureChosen =
    !parameters.showSignature ||
    parameters.stampGraphic === "NONE" ||
    signaturePicked;
  const stampPlacement = useCertSignStampPlacement({
    file: singleFile,
    parameters: stampParameters,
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
  const [closedSteps, setClosedSteps] = useState<ReadonlySet<SettingsStep>>(
    () => new Set(["placement"]),
  );
  const setStepClosed = (step: SettingsStep, closed: boolean) =>
    setClosedSteps((current) => {
      if (current.has(step) === closed) return current;
      const next = new Set(current);
      if (closed) next.add(step);
      else next.delete(step);
      return next;
    });
  // The certificate step stays open after the upload so the optional password
  // can follow it, closes once the user moves on to the appearance step, and
  // reopens if the certificate stops being usable.
  const [wasReady, setWasReady] = useState(certificateReady);
  if (wasReady !== certificateReady) {
    setWasReady(certificateReady);
    if (!certificateReady) setStepClosed("certificate", false);
  }
  // Each pick opens the placement step and scrolls the settings to their end,
  // with the appearance step left open so More options shows above it.
  const placementStep = useRef<HTMLDivElement>(null);
  const [placementRequest, setPlacementRequest] = useState(0);
  useEffect(() => {
    const placement = placementStep.current;
    if (placementRequest === 0 || !placement) return;
    const list = scrollingAncestor(placement);
    if (!list) return;
    let following = true;
    // The end of the list rather than of the step: the Sign button floats over
    // the bottom of the list, and the list's own end leaves room for it.
    const toEnd = () => {
      if (following)
        list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    };
    const stopFollowing = () => {
      following = false;
    };
    // The step's content arrives over several renders (the page layout loads,
    // then its fields), so the scroll follows each growth until the user takes
    // over the scrolling themselves.
    const growth = new ResizeObserver(toEnd);
    growth.observe(placement);
    const userScrolls = ["wheel", "touchmove", "keydown"] as const;
    for (const event of userScrolls) {
      window.addEventListener(event, stopFollowing, { passive: true });
    }
    toEnd();
    return () => {
      growth.disconnect();
      for (const event of userScrolls) {
        window.removeEventListener(event, stopFollowing);
      }
    };
  }, [placementRequest]);
  const onSignaturePicked = () => {
    setSignaturePicked(true);
    setStepClosed("placement", false);
    setPlacementRequest((request) => request + 1);
  };

  /** Header behaviour for a settings step: once results exist, any click starts over. */
  const stepCollapse = (step: SettingsStep, openable = true) => ({
    isCollapsed: base.settingsCollapsed || !openable || closedSteps.has(step),
    onCollapsedClick: base.settingsCollapsed
      ? base.handleSettingsReset
      : openable
        ? () => setStepClosed(step, !closedSteps.has(step))
        : undefined,
  });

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
        ...stepCollapse("source"),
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
              ...stepCollapse("certificate"),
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
              title: t("certSign.signer.stepTitle", "Sign as"),
              ...stepCollapse("device"),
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
        ...stepCollapse("appearance", certificateReady),
        tooltip: appearanceTips,
        content: (
          <SignatureAppearanceSettings
            parameters={base.params.parameters}
            onParameterChange={base.params.updateParameter}
            disabled={base.endpointLoading}
            preview={stampPlacement.preview}
            onStarted={() => setStepClosed("certificate", true)}
            signaturePicked={signaturePicked}
            onSignaturePicked={onSignaturePicked}
          />
        ),
      },
      {
        title: t(
          "certSign.appearance.placement.stepTitle",
          "Signature placement",
        ),
        isVisible: base.params.parameters.showSignature,
        ...stepCollapse("placement", certificateReady),
        content: (
          <div ref={placementStep}>
            <SignaturePlacementSettings
              parameters={base.params.parameters}
              onParameterChange={base.params.updateParameter}
              disabled={base.endpointLoading}
              placement={singleFile ? stampPlacement : undefined}
            />
          </div>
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
        signatureChosen &&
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
