import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { StatusBadge } from "@editor/ui/StatusBadge";
import { SigningSessionHeader } from "@editor/components/shared/signing/SigningSessionHeader";
import { alert } from "@editor/components/toast";
import type {
  SignatureOverlayAPI,
  SignaturePreview,
} from "@editor/components/viewer/viewerTypes";
import { useSigningOverlay } from "@editor/contexts/SigningOverlayContext";
import { useFileActions } from "@editor/contexts/file/fileHooks";
import { useViewer } from "@editor/contexts/ViewerContext";
import { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";
import SignControlsPanel from "@editor/components/tools/certSign/panels/SignControlsPanel";
import { Tabs } from "@editor/ui/Tabs";
import { useCertificateConfig } from "@editor/components/tools/certSign/modals/CertificateConfigModal";
import type { CertificateSubmitData } from "@editor/components/tools/certSign/modals/CertificateConfigModal";
import type { SigningRequestData } from "@editor/hooks/signing/useSigningSessionController";
import { getSubmittedSignaturePreviews } from "@editor/utils/signingPreviews";
import { ParticipantListPanel } from "@editor/components/tools/certSign/panels/ParticipantListPanel";

interface SignRequestPanelProps {
  data: SigningRequestData;
}

/** Controls for a sign request: drives viewer placement via the overlay context and reads placed signatures via the overlay API ref. */
type SignTab = "sign" | "certificate";

const SignRequestPanel = ({ data }: SignRequestPanelProps) => {
  const { t } = useTranslation();
  const {
    signRequest,
    pdfFile,
    onSign,
    onDecline,
    onRefresh,
    onBack,
    canSign,
  } = data;
  const { actions: fileActions } = useFileActions();
  const { scrollActions } = useViewer();
  const { setOverlay } = useSigningOverlay();

  // Imperative handle to the viewer's signature overlay layer.
  const overlayApiRef = useRef<SignatureOverlayAPI | null>(null);

  const [signatureConfig, setSignatureConfig] = useState<SignParameters | null>(
    canSign
      ? {
          signatureType: "canvas",
          signerName: "",
          fontFamily: "Helvetica",
          fontSize: 16,
          textColor: "#000000",
        }
      : null,
  );
  const [previews, setPreviews] = useState<SignaturePreview[]>([]);
  const [placementMode, setPlacementMode] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [signing, setSigning] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const submittedPreviews = useMemo(
    () => getSubmittedSignaturePreviews(signRequest),
    [signRequest],
  );

  useEffect(() => {
    if (signRequest.finalized || signing || declining) return;
    const timer = setInterval(() => {
      void onRefresh();
    }, 30000);
    return () => clearInterval(timer);
  }, [signRequest.finalized, signing, declining, onRefresh]);

  const refreshPreview = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const signControlsVisible = canSign && signatureConfig !== null;
  const [tab, setTab] = useState<SignTab>("sign");
  const certificate = useCertificateConfig({
    active: canSign,
    disabled: signing || declining,
    defaultReason: signRequest.reason || "",
    defaultLocation: signRequest.location || "",
  });

  useEffect(() => {
    if (!canSign) overlayApiRef.current?.clearPreviews();
  }, [canSign]);

  // Undo and redo availability only changes along with the previews.
  const handlePreviewsChange = useCallback((next: SignaturePreview[]) => {
    setPreviews(next);
    setCanUndo(Boolean(overlayApiRef.current?.canUndo()));
    setCanRedo(Boolean(overlayApiRef.current?.canRedo()));
  }, []);

  // Drive the shared viewer: show the document and (when the user can sign)
  // enable interactive placement of the selected signature.
  const placementData = signatureConfig?.signatureData;
  const placementType = signatureConfig?.signatureType;
  useEffect(() => {
    setOverlay({
      file: pdfFile,
      readOnlySignaturePreviews: submittedPreviews,
      signaturePreviewsReadOnly: !canSign,
      signaturePlacementMode: signControlsVisible ? placementMode : false,
      signaturePlacementData: signControlsVisible ? placementData : undefined,
      signaturePlacementType: signControlsVisible ? placementType : undefined,
      onSignaturePreviewsChange: handlePreviewsChange,
      signatureOverlayApiRef: overlayApiRef,
    });
  }, [
    pdfFile,
    submittedPreviews,
    canSign,
    signControlsVisible,
    placementMode,
    placementData,
    placementType,
    handlePreviewsChange,
    setOverlay,
  ]);

  // Owner navigation may install its preview before this panel unmounts.
  useEffect(() => {
    return () =>
      setOverlay((current) =>
        current?.signatureOverlayApiRef === overlayApiRef ? null : current,
      );
  }, [setOverlay]);

  const handleSign = async (
    certData: CertificateSubmitData,
    reason?: string,
    location?: string,
  ) => {
    const previews = overlayApiRef.current?.getSignaturePreviews() || [];

    setSigning(true);
    try {
      const formData = new FormData();

      if (certData.certType === "UPLOAD") {
        const {
          uploadFormat,
          p12File,
          privateKeyFile,
          certFile,
          jksFile,
          password,
        } = certData;
        formData.append("certType", uploadFormat);
        switch (uploadFormat) {
          case "PKCS12":
          case "PFX":
            if (!p12File) {
              alert({
                alertType: "error",
                title: t("common.error"),
                body: t(
                  "certSign.collab.signRequest.noCertificate",
                  "Please select a certificate file",
                ),
              });
              setSigning(false);
              return;
            }
            formData.append("p12File", p12File);
            break;
          case "PEM":
            if (!privateKeyFile || !certFile) {
              alert({
                alertType: "error",
                title: t("common.error"),
                body: t(
                  "certSign.collab.signRequest.noCertificate",
                  "Please select a certificate file",
                ),
              });
              setSigning(false);
              return;
            }
            formData.append("privateKeyFile", privateKeyFile);
            formData.append("certFile", certFile);
            break;
          case "JKS":
            if (!jksFile) {
              alert({
                alertType: "error",
                title: t("common.error"),
                body: t(
                  "certSign.collab.signRequest.noCertificate",
                  "Please select a certificate file",
                ),
              });
              setSigning(false);
              return;
            }
            formData.append("jksFile", jksFile);
            break;
        }
        if (password) {
          formData.append("password", password);
        }
      } else {
        formData.append("certType", certData.certType);
      }

      // Signature appearance settings from the sign request
      if (signRequest.showSignature !== undefined) {
        formData.append("showSignature", signRequest.showSignature.toString());
      }
      if (
        signRequest.pageNumber !== undefined &&
        signRequest.pageNumber !== null
      ) {
        formData.append("pageNumber", signRequest.pageNumber.toString());
      }

      // Participant-provided reason/location override session defaults
      if (reason && reason.trim()) {
        formData.append("reason", reason);
      } else if (signRequest.reason) {
        formData.append("reason", signRequest.reason);
      }

      if (location && location.trim()) {
        formData.append("location", location);
      } else if (signRequest.location) {
        formData.append("location", signRequest.location);
      }

      if (signRequest.showLogo !== undefined) {
        formData.append("showLogo", signRequest.showLogo.toString());
      }

      // All placed wet signatures (coordinates are page fractions)
      if (previews.length > 0) {
        const wetSignaturesJson = previews.map((preview) => ({
          type: preview.signatureType,
          data: preview.signatureData,
          page: preview.pageIndex,
          x: preview.x,
          y: preview.y,
          width: preview.width,
          height: preview.height,
        }));
        formData.append("wetSignaturesData", JSON.stringify(wetSignaturesJson));
      }

      await onSign(formData);
      overlayApiRef.current?.clearPreviews();
    } finally {
      setSigning(false);
    }
  };

  const handleDecline = async () => {
    setDeclining(true);
    try {
      await onDecline();
    } catch (error) {
      console.error("Failed to decline request:", error);
      setDeclining(false);
    }
  };

  const handleAddToActiveFiles = async () => {
    await fileActions.addFiles([pdfFile], { skipUploadTracking: true });
    alert({
      alertType: "success",
      title: t("success"),
      body: t(
        "certSign.collab.signRequest.addedToFiles",
        "Document added to active files",
      ),
      expandable: false,
      durationMs: 2500,
    });
    onBack();
    data.onOpenFiles?.();
  };

  const handleDeleteSelected = () => {
    overlayApiRef.current?.deleteSelected?.();
  };

  return (
    <div className="signing-detail">
      <div className="signing-detail__body">
        <SigningSessionHeader
          documentName={signRequest.documentName}
          owner={signRequest.ownerUsername}
          createdAt={signRequest.createdAt}
          dueDate={signRequest.dueDate}
          message={signRequest.message}
          status={
            <StatusBadge
              tone={
                signRequest.finalized || signRequest.myStatus === "SIGNED"
                  ? "success"
                  : signRequest.myStatus === "DECLINED"
                    ? "neutral"
                    : "info"
              }
            >
              {signRequest.finalized
                ? t("certSign.collab.sessionList.finalized", "Finalized")
                : signRequest.myStatus === "SIGNED"
                  ? t("signMenu.submitted", "Submitted · awaiting finalization")
                  : signRequest.myStatus === "DECLINED"
                    ? t("certSign.declined", "Declined")
                    : t("signWorkspace.needsYou", "Needs your signature")}
            </StatusBadge>
          }
        />
        {!signRequest.finalized && !canSign && (
          <p className="signing-detail__hint">
            {t(
              "signingDetail.inProgressPreview",
              "In-progress preview with submitted signatures. The owner has not finalized this document yet.",
            )}
          </p>
        )}
        {!canSign && (
          <div className="signing-detail__summary" role="status">
            <Icon
              name={
                signRequest.finalized || signRequest.myStatus === "SIGNED"
                  ? "circle-check"
                  : "info"
              }
              size={24}
            />
            <h3>
              {signRequest.finalized
                ? t("signingDetail.finalDocument", "Signed document")
                : signRequest.myStatus === "SIGNED"
                  ? t(
                      "signingDetail.signatureSubmitted",
                      "Your signature is submitted",
                    )
                  : t("signingDetail.requestClosed", "This request is closed")}
            </h3>
            <p>
              {signRequest.finalized
                ? t(
                    "certSign.collab.signRequest.closed",
                    "This session is finalized. You can view the final document, but no further signatures or declines are accepted.",
                  )
                : signRequest.myStatus === "SIGNED"
                  ? data.onManageSession
                    ? t(
                        "signingDetail.ownerNext",
                        "Return to your session to review everyone's signatures and finalize the document when you are ready.",
                      )
                    : t(
                        "signingDetail.awaitingOwner",
                        "The owner will finalize the document once they are ready.",
                      )
                  : t(
                      "signingDetail.viewOnly",
                      "You can still review the document here.",
                    )}
            </p>
          </div>
        )}
        {signRequest.participants && (
          <ParticipantListPanel
            participants={signRequest.participants}
            finalized={Boolean(signRequest.finalized)}
          />
        )}
        {canSign && (
          <Tabs<SignTab>
            items={[
              { key: "sign", label: t("signingDetail.tabSign", "Sign") },
              {
                key: "certificate",
                label: t("signingDetail.tabCertificate", "Digital certificate"),
                // Marks the tab that holds back Complete & Sign.
                dotColor:
                  certificate.canSubmit || signing || declining
                    ? undefined
                    : "var(--c-warning)",
              },
            ]}
            activeKey={tab}
            onChange={setTab}
            variant="underline"
            ariaLabel={t("signingDetail.signingSteps", "Signing steps")}
          />
        )}
        {/* Both stay mounted, so the signature in hand and the chosen
            certificate survive switching. */}
        {signControlsVisible && (
          <div className="signing-detail__tabpanel" hidden={tab !== "sign"}>
            <SignControlsPanel
              placementMode={placementMode}
              onPlacementModeChange={setPlacementMode}
              onSignatureSelected={setSignatureConfig}
              signatureConfig={signatureConfig}
              previews={previews}
              onShowPreview={(preview) => {
                scrollActions.scrollToPage(preview.pageIndex + 1);
                overlayApiRef.current?.select(preview.id);
              }}
              onRemovePreview={(preview) =>
                overlayApiRef.current?.remove(preview.id)
              }
              onDeleteSelected={handleDeleteSelected}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={() => overlayApiRef.current?.undo()}
              onRedo={() => overlayApiRef.current?.redo()}
              disabled={signing || declining}
            />
          </div>
        )}
        {canSign && (
          <div
            className="signing-detail__tabpanel"
            hidden={tab !== "certificate"}
          >
            {certificate.fields}
          </div>
        )}
      </div>
      <footer className="signing-detail__footer">
        {data.onManageSession && (
          <Button
            variant="secondary"
            onClick={data.onManageSession}
            disabled={signing || declining}
          >
            {t("signingDetail.manageSession", "Manage signing session")}
          </Button>
        )}
        {canSign ? (
          <>
            <Button
              leftSection={<Icon name="check" size={18} />}
              onClick={() => {
                setPlacementMode(false);
                void certificate.submit(handleSign);
              }}
              disabled={declining || !certificate.canSubmit}
              loading={signing}
              fullWidth
              data-testid="complete-and-sign"
            >
              {t(
                "certSign.collab.signRequest.completeAndSign",
                "Complete & Sign",
              )}
            </Button>
            <div className="signing-detail__secondary">
              <Button
                variant="tertiary"
                size="sm"
                overflow="hidden"
                leftSection={<Icon name="arrow-left" size={16} />}
                onClick={onBack}
                disabled={declining || signing}
              >
                {t("sign.request.later", "Sign later")}
              </Button>
              <Button
                variant="tertiary"
                size="sm"
                overflow="hidden"
                accent="danger"
                leftSection={<Icon name="circle-x" size={16} />}
                onClick={handleDecline}
                loading={declining}
                disabled={signing}
              >
                {t("sign.request.decline", "Decline")}
              </Button>
            </div>
          </>
        ) : (
          <div className="signing-detail__secondary">
            {!signRequest.finalized && (
              <Button
                variant="tertiary"
                size="sm"
                leftSection={<Icon name="refresh-cw" size={16} />}
                onClick={refreshPreview}
                loading={refreshing}
              >
                {t("signingDetail.refreshPreview", "Refresh preview")}
              </Button>
            )}
            <Button
              variant="tertiary"
              leftSection={<Icon name="folder-open" size={16} />}
              onClick={handleAddToActiveFiles}
              size="sm"
            >
              {t(
                "certSign.collab.signRequest.addToFiles",
                "Add to Active Files",
              )}
            </Button>
          </div>
        )}
      </footer>
    </div>
  );
};

export default SignRequestPanel;
