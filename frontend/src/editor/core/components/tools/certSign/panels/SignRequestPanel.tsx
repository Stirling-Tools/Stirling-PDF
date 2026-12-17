import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon, type IconName } from "@editor/ui/Icon";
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
import { useCertSignSuite } from "@editor/components/tools/certSign/panels/useCertSignSuite";
import type { CertificateSubmitData } from "@editor/components/tools/certSign/modals/CertificateConfigModal";
import type { SigningRequestData } from "@editor/hooks/signing/useSigningSessionController";
import { getSubmittedSignaturePreviews } from "@editor/utils/signingPreviews";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { useAuth } from "@editor/auth/UseSession";
import { PlaceholderAction } from "@editor/components/shared/signing/PlaceholderAction";
import {
  isBoxFilled,
  loadSigningRequirements,
  signBoxImage,
  requirementsFor,
  type FieldKind,
  type MyRequirements,
  type RequestField,
} from "@editor/utils/signingRequirements";
import { SigningProgress } from "@editor/components/shared/signing/SigningProgress";
import {
  SignerDebugPanel,
  type DebugStatus,
} from "@editor/components/shared/signing/SignerDebugPanel";
import { Checkbox } from "@editor/ui/Checkbox";
import { Input } from "@editor/ui/Input";

interface SignRequestPanelProps {
  data: SigningRequestData;
  /** Signer states to open in, on top of what the sender set. */
  initialDebug?: Partial<MyRequirements>;
}

/** Controls for a sign request: drives viewer placement via the overlay context and reads placed signatures via the overlay API ref. */
type SignTab = "sign" | "certificate";

const FIELD_ICONS: Record<FieldKind, IconName> = {
  signature: "signature",
  initials: "signature",
  date: "calendar",
  name: "user",
  text: "type",
};

const BLOCKED_ICONS: Record<"expired" | "copy" | "waiting", IconName> = {
  expired: "clock",
  copy: "copy",
  waiting: "users",
};

const SignRequestPanel = ({ data, initialDebug }: SignRequestPanelProps) => {
  const { t } = useTranslation();
  const {
    signRequest: liveRequest,
    pdfFile,
    onSign,
    onDecline,
    onRefresh,
    onBack,
    canSign: canSignRequest,
  } = data;
  const [debugStatus, setDebugStatus] = useState<DebugStatus>("live");
  const [debugRequirements, setDebugRequirements] =
    useState<MyRequirements | null>(null);
  const [debugStart, setDebugStart] = useState(initialDebug);
  const signRequest = useMemo(
    () =>
      debugStatus === "live"
        ? liveRequest
        : {
            ...liveRequest,
            finalized: debugStatus === "finalized",
            myStatus:
              debugStatus === "declined"
                ? ("DECLINED" as const)
                : ("SIGNED" as const),
          },
    [liveRequest, debugStatus],
  );
  const { actions: fileActions } = useFileActions();
  const { scrollActions } = useViewer();
  const { setOverlay } = useSigningOverlay();

  // Imperative handle to the viewer's signature overlay layer.
  const overlayApiRef = useRef<SignatureOverlayAPI | null>(null);

  const [signatureConfig, setSignatureConfig] = useState<SignParameters | null>(
    canSignRequest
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

  const { user } = useAuth();
  const senderRequirements = useMemo(
    () =>
      requirementsFor(
        loadSigningRequirements(liveRequest.documentName),
        {
          userId: user?.id ? Number(user.id) : undefined,
          username: user?.username,
          email: user?.email,
        },
        liveRequest,
      ),
    [liveRequest, user?.id, user?.username, user?.email],
  );
  const requirements =
    debugRequirements ??
    (debugStart
      ? { ...senderRequirements, ...debugStart }
      : senderRequirements);
  const [unlocked, setUnlocked] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const gated = (requirements.accessCode || requirements.consent) && !unlocked;
  // Why an open request still can't be acted on yet, if it can't.
  const blocked =
    !canSignRequest || debugStatus !== "live"
      ? null
      : requirements.expired
        ? "expired"
        : requirements.role === "copy"
          ? "copy"
          : requirements.waitingFor.length > 0
            ? "waiting"
            : gated
              ? "gate"
              : null;
  const canSign = canSignRequest && debugStatus === "live" && !blocked;
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const textFields = requirements.autoFields.filter((f) => f.kind === "text");
  const fieldsReady = textFields.every((f) => fieldValues[f.id]?.trim());
  const approving = requirements.role === "approver";
  const needsDrawn = !approving && requirements.level !== "certificate";
  const needsCertificate = !approving && requirements.level !== "drawn";
  const boxes = needsDrawn ? requirements.boxes : null;
  const openBoxes = useMemo(
    () => (boxes ?? []).filter((box) => !isBoxFilled(box, previews)),
    [boxes, previews],
  );
  const boxLabel = (kind: FieldKind) =>
    kind === "signature"
      ? t("signWorkspace.requirements.boxSignature", "Signature")
      : t("signWorkspace.requirements.boxInitials", "Initials");
  const boxPreviews = useMemo<SignaturePreview[]>(
    () =>
      openBoxes.map((box) => ({
        id: box.id,
        pageIndex: box.pageIndex,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        signatureData: signBoxImage(
          box.kind === "signature"
            ? t("signingDetail.signHere", "Sign here")
            : t("signingDetail.initialHere", "Initial here"),
        ),
        signatureType: "image",
      })),
    [openBoxes, t],
  );

  const signControlsVisible = canSign && needsDrawn && signatureConfig !== null;
  const chosenSignature = signatureConfig?.signatureData;
  // Puts the chosen signature into boxes, fitted and centred, as one undo step.
  const applyToBoxes = async (targets: RequestField[]) => {
    if (!chosenSignature || targets.length === 0) return;
    const image = new Image();
    image.src = chosenSignature;
    await image.decode().catch(() => undefined);
    const aspect =
      image.naturalWidth && image.naturalHeight
        ? image.naturalWidth / image.naturalHeight
        : 3;
    overlayApiRef.current?.add(
      targets.map((box) => {
        // Box sizes are page fractions, so the page's shape cancels out of the fit.
        const width = Math.min(box.width, box.height * aspect);
        const height = Math.min(box.height, width / aspect);
        return {
          id: `box-${box.id}-${Date.now()}`,
          pageIndex: box.pageIndex,
          x: box.x + (box.width - width) / 2,
          y: box.y + (box.height - height) / 2,
          width,
          height,
          signatureData: chosenSignature,
          signatureType: signatureConfig?.signatureType ?? "image",
        };
      }),
    );
  };
  const clearBox = (box: RequestField) => {
    for (const preview of previews)
      if (isBoxFilled(box, [preview]))
        overlayApiRef.current?.remove(preview.id);
  };
  const [tab, setTab] = useState<SignTab>("sign");
  const certificate = useCertSignSuite({
    disabled: signing || declining,
    defaultReason: signRequest.reason || "",
    defaultLocation: signRequest.location || "",
  });
  const drawnReady =
    !needsDrawn || (boxes ? openBoxes.length === 0 : previews.length > 0);
  const certificateReady = !needsCertificate || certificate.canSubmit;
  const busy = signing || declining;
  // Without a certificate step the server seals the document, so any choice will do.
  const completeAndSign = () =>
    needsCertificate
      ? certificate.submit(handleSign)
      : handleSign({
          certType: "SERVER",
          uploadFormat: "PKCS12",
          p12File: null,
          privateKeyFile: null,
          certFile: null,
          jksFile: null,
          password: "",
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
      readOnlySignaturePreviews: [...submittedPreviews, ...boxPreviews],
      signaturePreviewsReadOnly: !canSign,
      // Boxes are filled from the panel, so the page takes no free placement.
      signaturePlacementMode:
        signControlsVisible && !boxes ? placementMode : false,
      signaturePlacementData: signControlsVisible ? placementData : undefined,
      signaturePlacementType: signControlsVisible ? placementType : undefined,
      onSignaturePreviewsChange: handlePreviewsChange,
      signatureOverlayApiRef: overlayApiRef,
    });
  }, [
    pdfFile,
    submittedPreviews,
    boxPreviews,
    boxes,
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
          message={requirements.message || signRequest.message}
          status={
            <StatusBadge
              tone={
                signRequest.finalized || signRequest.myStatus === "SIGNED"
                  ? "success"
                  : signRequest.myStatus === "DECLINED" ||
                      blocked === "expired" ||
                      blocked === "copy"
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
                    : blocked === "expired"
                      ? t("signingDetail.statusExpired", "Expired")
                      : blocked === "copy"
                        ? t("signingDetail.statusCopy", "Copy only")
                        : blocked === "waiting"
                          ? t(
                              "signingDetail.statusWaiting",
                              "Not your turn yet",
                            )
                          : t("signWorkspace.needsYou", "Needs your signature")}
            </StatusBadge>
          }
        />
        {canSign && (
          <p className="signing-detail__needs">
            <span>{t("signingDetail.needs", "Needs")}</span>
            {needsDrawn && (
              <span className="signing-detail__need">
                <Icon name="signature" size={14} />
                {boxes
                  ? t("signingDetail.needsBoxes", "{{count}} boxes", {
                      count: boxes.length,
                    })
                  : t("signingDetail.needsSignature", "Signature")}
              </span>
            )}
            {approving && (
              <span className="signing-detail__need">
                <Icon name="circle-check" size={14} />
                {t("signingDetail.needsApproval", "Your approval")}
              </span>
            )}
            {needsCertificate && (
              <span className="signing-detail__need">
                <Icon name="shield-check" size={14} />
                {t("signingDetail.tabCertificate", "Digital certificate")}
              </span>
            )}
          </p>
        )}
        {canSign && requirements.autoFields.length > 0 && (
          <section
            className="signing-detail__boxes signing-detail__fields"
            aria-labelledby="sign-request-fields"
          >
            <h3 id="sign-request-fields">
              {t("signingDetail.yourFields", "Your fields")}
            </h3>
            <ul>
              {requirements.autoFields.map((field, index) => (
                <li key={field.id}>
                  <Icon name={FIELD_ICONS[field.kind]} size={16} />
                  {field.kind === "text" ? (
                    <Input
                      inputSize="sm"
                      aria-label={t(
                        "signingDetail.textField",
                        "Text field {{n}}",
                        { n: index + 1 },
                      )}
                      placeholder={t(
                        "signingDetail.textFieldPlaceholder",
                        "Type your answer",
                      )}
                      value={fieldValues[field.id] ?? ""}
                      onChange={(event) =>
                        setFieldValues((values) => ({
                          ...values,
                          [field.id]: event.target.value,
                        }))
                      }
                    />
                  ) : (
                    <span>
                      {field.kind === "date"
                        ? new Date().toLocaleDateString()
                        : user?.username ||
                          t("signingDetail.yourName", "Your name")}
                    </span>
                  )}
                  <span className="signing-detail__box-page">
                    {field.kind === "text"
                      ? t("signWorkspace.requirements.page", "Page {{n}}", {
                          n: field.pageIndex + 1,
                        })
                      : t("signingDetail.filledForYou", "Filled for you")}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {blocked === "gate" && (
          <form
            className="signing-detail__summary signing-detail__gate"
            onSubmit={(event) => {
              event.preventDefault();
              setUnlocked(true);
            }}
          >
            <Icon name="lock" size={24} />
            <h3>
              {t("signingDetail.gateTitle", "Before you open this request")}
            </h3>
            {requirements.accessCode && (
              <label className="signing-detail__gate-code">
                {t(
                  "signingDetail.accessCodeLabel",
                  "Enter the access code {{owner}} gave you",
                  { owner: signRequest.ownerUsername },
                )}
                <Input
                  value={accessCode}
                  onChange={(event) => setAccessCode(event.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                />
              </label>
            )}
            {requirements.consent && (
              <Checkbox
                checked={agreed}
                onChange={(event) => setAgreed(event.target.checked)}
                label={t(
                  "signingDetail.consentLabel",
                  "I agree to sign this document electronically",
                )}
              />
            )}
            <Button
              type="submit"
              disabled={
                (requirements.accessCode && accessCode.trim().length < 4) ||
                (requirements.consent && !agreed)
              }
            >
              {t("signingDetail.gateContinue", "Continue")}
            </Button>
          </form>
        )}
        {blocked && blocked !== "gate" && (
          <div className="signing-detail__summary" role="status">
            <Icon name={BLOCKED_ICONS[blocked]} size={24} />
            <h3>
              {blocked === "expired"
                ? t("signingDetail.expiredTitle", "This request has expired")
                : blocked === "copy"
                  ? t("signingDetail.copyTitle", "You get a copy")
                  : t("signingDetail.waitingTitle", "Waiting for {{names}}", {
                      names: requirements.waitingFor.join(", "),
                    })}
            </h3>
            <p>
              {blocked === "expired"
                ? t(
                    "signingDetail.expiredBody",
                    "It can no longer be signed. Ask {{owner}} to send it again.",
                    { owner: signRequest.ownerUsername },
                  )
                : blocked === "copy"
                  ? t(
                      "signingDetail.copyBody",
                      "Nothing is needed from you. You'll get the finished document once everyone has signed.",
                    )
                  : t(
                      "signingDetail.waitingBody",
                      "This request is signed in order. It opens for you once they've signed.",
                    )}
            </p>
          </div>
        )}
        {!signRequest.finalized && !canSign && !blocked && (
          <p className="signing-detail__hint">
            {t(
              "signingDetail.inProgressPreview",
              "In-progress preview with submitted signatures. The owner has not finalized this document yet.",
            )}
          </p>
        )}
        {!canSign && !blocked && (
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
          <SigningProgress
            participants={signRequest.participants}
            footer={
              <PlaceholderAction
                label={t("signWorkspace.placeholder.order", "Signing order")}
                icon="users"
                description={t(
                  "signWorkspace.placeholder.orderBody",
                  "Shows who signs before and after you. When the request is in order, signing opens only once it's your turn.",
                )}
              />
            }
          />
        )}
        {canSign && needsDrawn && needsCertificate && (
          <Tabs<SignTab>
            items={[
              {
                key: "sign",
                label: t("signingDetail.tabSign", "Sign"),
                // Each dot marks a tab that still holds back Complete & Sign.
                dotColor: drawnReady || busy ? undefined : "var(--c-warning)",
              },
              {
                key: "certificate",
                label: t("signingDetail.tabCertificate", "Digital certificate"),
                dotColor:
                  certificateReady || busy ? undefined : "var(--c-warning)",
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
          <div
            className="signing-detail__tabpanel"
            hidden={needsCertificate && tab !== "sign"}
          >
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
              pickOnly={Boolean(boxes)}
            />
            {boxes && (
              <section
                className="signing-detail__boxes"
                aria-labelledby="sign-request-boxes"
              >
                <h3 id="sign-request-boxes">
                  {t("signingDetail.yourBoxes", "Your boxes")}
                  <span>
                    {t("signingDetail.boxesDone", "{{done}} of {{total}}", {
                      done: boxes.length - openBoxes.length,
                      total: boxes.length,
                    })}
                  </span>
                  {openBoxes.length > 1 && (
                    <Button
                      variant="tertiary"
                      size="sm"
                      className="signing-detail__box-all"
                      disabled={!chosenSignature || busy}
                      onClick={() => void applyToBoxes(openBoxes)}
                    >
                      {t("signingDetail.applyAll", "Apply to all")}
                    </Button>
                  )}
                </h3>
                <ul>
                  {boxes.map((box) => {
                    const done = !openBoxes.includes(box);
                    return (
                      <li key={box.id} data-done={done || undefined}>
                        <Icon
                          name={done ? "circle-check" : "circle-dashed"}
                          size={16}
                        />
                        <span>{boxLabel(box.kind)}</span>
                        <span className="signing-detail__box-page">
                          {t("signWorkspace.requirements.page", "Page {{n}}", {
                            n: box.pageIndex + 1,
                          })}
                        </span>
                        {done ? (
                          <Button
                            variant="tertiary"
                            size="sm"
                            disabled={busy}
                            onClick={() => clearBox(box)}
                          >
                            {t("signingDetail.clearBox", "Clear")}
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!chosenSignature || busy}
                            onClick={() => {
                              scrollActions.scrollToPage(box.pageIndex + 1);
                              void applyToBoxes([box]);
                            }}
                          >
                            {t("signingDetail.applyBox", "Apply")}
                          </Button>
                        )}
                        <ActionIcon
                          variant="tertiary"
                          size="sm"
                          aria-label={t(
                            "signingDetail.showBox",
                            "Show {{name}} box",
                            { name: boxLabel(box.kind) },
                          )}
                          onClick={() =>
                            scrollActions.scrollToPage(box.pageIndex + 1)
                          }
                        >
                          <Icon name="locate-fixed" size={16} />
                        </ActionIcon>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        )}
        {canSign && approving && (
          <p className="signing-detail__hint">
            {t(
              "signingDetail.approveHint",
              "You're asked to approve this document. Approving adds no signature.",
            )}
          </p>
        )}
        {canSign && !approving && !needsCertificate && (
          <p className="signing-detail__hint">
            {t(
              "signingDetail.sealedHint",
              "No certificate needed from you. The finished document is sealed with the organization's certificate.",
            )}
          </p>
        )}
        {canSign && needsCertificate && (
          <div
            className="signing-detail__tabpanel signing-detail__tabpanel--certificate"
            hidden={needsDrawn && tab !== "certificate"}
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
                void completeAndSign();
              }}
              disabled={
                busy || !drawnReady || !certificateReady || !fieldsReady
              }
              loading={signing}
              fullWidth
              data-testid="complete-and-sign"
            >
              {approving
                ? t("signingDetail.approve", "Approve")
                : t(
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
              <PlaceholderAction
                label={t("signWorkspace.placeholder.reassign", "Reassign")}
                icon="user-plus"
                description={t(
                  "signWorkspace.placeholder.reassignBody",
                  "Hands this request to someone else to sign in your place. The requester is told.",
                )}
              />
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
      {import.meta.env.DEV && (
        <SignerDebugPanel
          requirements={requirements}
          status={debugStatus}
          overridden={debugRequirements !== null || debugStart !== undefined}
          onChange={(next) => {
            setDebugRequirements(next);
            setUnlocked(false);
          }}
          onStatusChange={setDebugStatus}
          onReset={() => {
            setDebugRequirements(null);
            setDebugStart(undefined);
            setDebugStatus("live");
            setUnlocked(false);
          }}
        />
      )}
    </div>
  );
};

export default SignRequestPanel;
