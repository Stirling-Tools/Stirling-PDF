import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlaceholderAction } from "@editor/components/shared/signing/PlaceholderAction";
import { Loader, Stack, Text } from "@mantine/core";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { StatusBadge } from "@editor/ui/StatusBadge";
import { useParticipantSession } from "@editor/hooks/workflow/useParticipantSession";
import workflowService from "@editor/services/workflowService";
import { CreateSignatureModal } from "@editor/components/tools/sign/createSignature/CreateSignatureModal";
import { defaultSignatureName } from "@editor/components/tools/sign/createSignature/createTabs";
import { PlacementStatus } from "@editor/components/tools/sign/wallet/PlacementStatus";
import { uniqueName } from "@editor/utils/uniqueName";
import { SigningSessionHeader } from "@editor/components/shared/signing/SigningSessionHeader";
import {
  SignatureChoices,
  type SignatureChoice,
} from "@editor/components/shared/signing/SignatureChoices";
import {
  CertificateConfigModal,
  type CertificateSubmitData,
} from "@editor/components/tools/certSign/modals/CertificateConfigModal";
import {
  GuestDocumentPages,
  type GuestMark,
} from "@editor/components/workflow/GuestDocumentPages";
import "@editor/components/shared/signing/signingDetail.css";
import styles from "@editor/components/workflow/ParticipantView.module.css";

interface ParticipantViewProps {
  token: string;
}

// Nothing a guest creates is kept: they have no library to save to.
const NO_LIBRARY = {
  canSave: false,
  canShare: false,
  maxLimit: 0,
  browserStorage: false,
};

// A guest has no account, so no personal certificate. The server's is offered, and the
// server refuses the submission if it has none.
const GUEST_CERTIFICATES = { personal: false, server: true };

interface GuestSignature extends SignatureChoice {
  aspect: number;
}

/** The page a guest opens from their emailed link: the same signing steps as in the app. */
const ParticipantView: React.FC<ParticipantViewProps> = ({ token }) => {
  const { t } = useTranslation();
  const {
    session,
    participant,
    loading,
    error,
    loadSession,
    decline,
    downloadDocument,
  } = useParticipantSession(token);

  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [signatures, setSignatures] = useState<GuestSignature[]>([]);
  const [placingKey, setPlacingKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [marks, setMarks] = useState<GuestMark[]>([]);
  const [certificateOpen, setCertificateOpen] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "danger";
    message: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    workflowService
      .getParticipantDocument(token)
      .then((blob) => {
        if (!cancelled) setPdfBlob(blob);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  const placing = signatures.find((sig) => sig.key === placingKey) ?? null;
  const stamp = useMemo(
    () =>
      placing ? { dataUrl: placing.dataUrl, aspect: placing.aspect } : null,
    [placing],
  );

  // Errors are left to the certificate dialog, which shows the server's reason.
  const sign = async (
    cert: CertificateSubmitData,
    reason?: string,
    location?: string,
  ) => {
    const upload = cert.certType === "UPLOAD";
    const format = cert.uploadFormat;
    await workflowService.submitSignature({
      participantToken: token,
      certType: upload ? format : cert.certType,
      password: upload ? cert.password : undefined,
      p12File:
        upload && (format === "PKCS12" || format === "PFX")
          ? (cert.p12File ?? undefined)
          : undefined,
      jksFile:
        upload && format === "JKS" ? (cert.jksFile ?? undefined) : undefined,
      privateKeyFile:
        upload && format === "PEM"
          ? (cert.privateKeyFile ?? undefined)
          : undefined,
      certFile:
        upload && format === "PEM" ? (cert.certFile ?? undefined) : undefined,
      showSignature: false,
      pageNumber: (marks[0]?.page ?? 0) + 1,
      reason,
      location,
      showLogo: true,
      wetSignaturesData:
        marks.length > 0
          ? JSON.stringify(
              marks.map(({ dataUrl, page, x, y, width, height }) => ({
                type: "image",
                data: dataUrl,
                page,
                x,
                y,
                width,
                height,
              })),
            )
          : undefined,
    });
    setCertificateOpen(false);
    setPlacingKey(null);
    setNotice({
      tone: "success",
      message: t(
        "workflow.participant.submitSuccess",
        "Signature submitted successfully!",
      ),
    });
    await loadSession(token);
  };

  const handleDecline = async () => {
    if (
      !window.confirm(
        t(
          "workflow.participant.declineConfirm",
          "Are you sure you want to decline signing this document?",
        ),
      )
    ) {
      return;
    }
    setNotice(null);
    setDeclining(true);
    try {
      await decline(token, "Declined by participant");
      setNotice({
        tone: "success",
        message: t(
          "workflow.participant.declineSuccess",
          "You have declined this signing request.",
        ),
      });
    } catch (err: unknown) {
      setNotice({
        tone: "danger",
        message: t(
          "workflow.participant.declineFailed",
          "Failed to decline: {{error}}",
          { error: err instanceof Error ? err.message : String(err) },
        ),
      });
    } finally {
      setDeclining(false);
    }
  };

  if (loading && !session) {
    return (
      <Stack align="center" justify="center" p="xl">
        <Loader size="lg" />
        <Text c="dimmed">
          {t("workflow.participant.loadingSession", "Loading session...")}
        </Text>
      </Stack>
    );
  }

  if (error && !session) {
    return (
      <Banner
        tone="danger"
        icon={<Icon name="info" size={20} />}
        title={t("workflow.participant.errorTitle", "Error")}
        description={error}
      />
    );
  }

  if (!session || !participant) {
    return (
      <Banner
        tone="warning"
        icon={<Icon name="info" size={20} />}
        description={t(
          "workflow.participant.sessionNotFound",
          "Session not found or access denied.",
        )}
      />
    );
  }

  const canSign =
    !participant.hasCompleted &&
    !participant.isExpired &&
    session.status === "IN_PROGRESS";

  return (
    <div className={styles.layout}>
      <main className={styles.document}>
        {pdfBlob ? (
          <GuestDocumentPages
            pdf={pdfBlob}
            marks={marks}
            onMarksChange={setMarks}
            stamp={canSign ? stamp : null}
            disabled={!canSign || certificateOpen}
          />
        ) : (
          <Stack align="center" p="xl">
            <Loader />
          </Stack>
        )}
      </main>

      <aside className={`signing-detail ${styles.panel}`}>
        <div className="signing-detail__body">
          <SigningSessionHeader
            documentName={session.documentName}
            owner={session.ownerUsername}
            createdAt={session.createdAt}
            dueDate={session.dueDate ?? ""}
            message={session.message ?? ""}
            status={
              <StatusBadge
                tone={
                  participant.status === "SIGNED"
                    ? "success"
                    : participant.status === "DECLINED"
                      ? "neutral"
                      : "info"
                }
              >
                {participant.status === "SIGNED"
                  ? t("workflow.participant.statusSigned", "Signed")
                  : participant.status === "DECLINED"
                    ? t("workflow.participant.statusDeclined", "Declined")
                    : t("signingDetail.requestTitle", "Signature request")}
              </StatusBadge>
            }
          />

          {notice && (
            <Banner
              tone={notice.tone}
              icon={
                <Icon
                  name={notice.tone === "success" ? "circle-check" : "info"}
                  size={20}
                />
              }
              description={notice.message}
              onDismiss={() => setNotice(null)}
            />
          )}

          {participant.isExpired && (
            <Banner
              tone="warning"
              icon={<Icon name="info" size={20} />}
              description={t(
                "workflow.participant.accessExpired",
                "Your access to this document has expired.",
              )}
            />
          )}

          {canSign && (
            <div className="signing-detail__placeholders">
              <PlaceholderAction
                label={t(
                  "signWorkspace.placeholder.verify",
                  "Verify your identity",
                )}
                icon="lock"
                variant="secondary"
                description={t(
                  "signWorkspace.placeholder.verifyBody",
                  "Before the document opens, the invitee enters a code sent to their email. Required when the requester turns on Confirm who they are.",
                )}
              />
              <PlaceholderAction
                label={t(
                  "signWorkspace.placeholder.consent",
                  "Consent to sign electronically",
                )}
                icon="badge-check"
                variant="secondary"
                description={t(
                  "signWorkspace.placeholder.consentBody",
                  "The invitee agrees to sign electronically before they can sign. The agreement is recorded in the audit trail.",
                )}
              />
            </div>
          )}

          {canSign && (
            <section className="signing-detail__section">
              <div className="signing-detail__heading">
                <h3>
                  {t("signingDetail.visibleSignature", "Visible signature")}
                </h3>
                <StatusBadge tone="neutral" showDot={false} size="sm">
                  {t("signingDetail.optional", "Optional")}
                </StatusBadge>
              </div>
              <SignatureChoices
                choices={signatures}
                placingKey={placingKey}
                onPick={(choice) =>
                  setPlacingKey(placingKey === choice.key ? null : choice.key)
                }
                onNew={() => setCreating(true)}
              />
              <PlacementStatus
                placing={placing?.label ?? null}
                onStop={() => setPlacingKey(null)}
              />
              {marks.length > 0 && (
                <p className="signing-detail__hint">
                  {t(
                    "workflow.participant.placedCount",
                    "{{count}} placed. Drag to move, or use the corner to resize.",
                    { count: marks.length },
                  )}
                </p>
              )}
            </section>
          )}
        </div>

        <footer className="signing-detail__footer">
          {canSign && (
            <>
              <h3>{t("signingDetail.readyToSign", "Ready to sign?")}</h3>
              <p className="signing-detail__hint">
                {t(
                  "signingDetail.certificateNext",
                  "Choose your certificate in the next step.",
                )}
              </p>
              <Button
                leftSection={<Icon name="check" size={18} />}
                onClick={() => setCertificateOpen(true)}
                disabled={declining}
                fullWidth
                data-testid="submit-signature-button"
              >
                {t(
                  "certSign.collab.signRequest.completeAndSign",
                  "Complete & Sign",
                )}
              </Button>
            </>
          )}
          <div className="signing-detail__secondary">
            <Button
              size="sm"
              variant="tertiary"
              leftSection={<Icon name="download" size={16} />}
              onClick={() => downloadDocument(token)}
            >
              {t("workflow.participant.downloadDocument", "Download Document")}
            </Button>
            {canSign && (
              <Button
                size="sm"
                variant="tertiary"
                accent="danger"
                leftSection={<Icon name="circle-x" size={16} />}
                onClick={handleDecline}
                loading={declining}
                data-testid="decline-button"
              >
                {t("workflow.participant.decline", "Decline")}
              </Button>
            )}
          </div>
        </footer>
      </aside>

      {creating && (
        <CreateSignatureModal
          initialTab="draw"
          onClose={() => setCreating(false)}
          onCreate={async (created) => {
            const signature: GuestSignature = {
              key: `guest-${signatures.length + 1}`,
              label: uniqueName(
                defaultSignatureName(t, created.source),
                signatures.map((sig) => sig.label),
              ),
              dataUrl: created.dataUrl,
              aspect: await imageAspect(created.dataUrl),
            };
            setSignatures((current) => [...current, signature]);
            setPlacingKey(signature.key);
            setCreating(false);
          }}
          limits={NO_LIBRARY}
          showPhoneTab={false}
          showSaveOptions={false}
          existingLabels={[]}
        />
      )}

      <CertificateConfigModal
        opened={certificateOpen}
        onClose={() => setCertificateOpen(false)}
        onSign={sign}
        signatureCount={marks.length}
        participantToken={token}
        availability={GUEST_CERTIFICATES}
        defaultReason={t(
          "workflow.participant.defaultReason",
          "Document Signing",
        )}
      />
    </div>
  );
};

function imageAspect(dataUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () =>
      resolve(image.naturalWidth / Math.max(1, image.naturalHeight));
    image.onerror = () => resolve(3);
    image.src = dataUrl;
  });
}

export default ParticipantView;
