import React, { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Stack,
  Text,
  Badge,
  Loader,
  Alert,
  TextInput,
  FileInput,
  Select,
} from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { useParticipantSession } from "@editor/hooks/workflow/useParticipantSession";
import { Icon } from "@editor/ui/Icon";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { uploadSafeFormData } from "@editor/utils/inMemoryUpload";
import workflowService from "@editor/services/workflowService";
import { CreateSignatureModal } from "@editor/components/tools/sign/createSignature/CreateSignatureModal";
import {
  GuestDocumentPages,
  type GuestMark,
  type GuestStamp,
} from "@editor/components/workflow/GuestDocumentPages";
import styles from "@editor/components/workflow/ParticipantView.module.css";
import { resolveToolErrorMessage } from "@editor/utils/toolErrorHandler";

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

const ParticipantView: React.FC<ParticipantViewProps> = ({ token }) => {
  const { t } = useTranslation();
  const {
    session,
    participant,
    loading,
    error,
    submitSignature,
    decline,
    downloadDocument,
  } = useParticipantSession(token);

  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [stamp, setStamp] = useState<GuestStamp | null>(null);
  const [creating, setCreating] = useState(false);
  const [marks, setMarks] = useState<GuestMark[]>([]);
  // A guest who only draws is signed with the server's certificate, which seals the PDF.
  const [certType, setCertType] = useState<string>("SERVER");
  const [password, setPassword] = useState<string>("");
  const [certFile, setCertFile] = useState<File | null>(null);
  const [location, setLocation] = useState<string>("");
  const [reason, setReason] = useState<string>(() =>
    t("workflow.participant.defaultReason", "Document Signing"),
  );
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [notification, setNotification] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  type CertValidationState =
    | { status: "idle" }
    | { status: "validating" }
    | { status: "valid"; notAfter: string | null; subjectName: string | null }
    | { status: "error"; message: string };

  const [certValidation, setCertValidation] = useState<CertValidationState>({
    status: "idle",
  });
  const validationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    if (certType === "SERVER" || !certFile) {
      setCertValidation({ status: "idle" });
      return;
    }

    if (validationTimerRef.current) clearTimeout(validationTimerRef.current);
    setCertValidation({ status: "validating" });

    validationTimerRef.current = setTimeout(async () => {
      try {
        const formData = new FormData();
        formData.append("participantToken", token);
        formData.append("certType", certType);
        formData.append("password", password);
        if (certType === "JKS") {
          formData.append("jksFile", certFile);
        } else {
          formData.append("p12File", certFile);
        }

        const res = await fetch(
          "/api/v1/workflow/participant/validate-certificate",
          {
            method: "POST",
            body: await uploadSafeFormData(formData),
          },
        );
        const data = await res.json();

        if (data.valid) {
          setCertValidation({
            status: "valid",
            notAfter: data.notAfter,
            subjectName: data.subjectName,
          });
        } else {
          setCertValidation({
            status: "error",
            message:
              data.error ??
              t(
                "certSign.collab.participant.certInvalidFallback",
                "Invalid certificate",
              ),
          });
        }
      } catch {
        setCertValidation({
          status: "error",
          message: t(
            "certSign.collab.participant.certNetworkError",
            "Could not validate certificate",
          ),
        });
      }
    }, 600);

    return () => {
      if (validationTimerRef.current) clearTimeout(validationTimerRef.current);
    };
  }, [certFile, password, certType, token]);

  const handleSubmitSignature = async () => {
    if (!certFile && certType !== "SERVER") {
      setNotification({
        type: "error",
        message: t(
          "workflow.participant.selectCertificateFile",
          "Please select a certificate file",
        ),
      });
      return;
    }
    // The server certificate only seals what the guest placed, so it needs a mark to seal.
    if (certType === "SERVER" && marks.length === 0) {
      setNotification({
        type: "error",
        message: t(
          "workflow.participant.placeSignatureFirst",
          "Place your signature on the document first.",
        ),
      });
      return;
    }

    setIsSubmitting(true);
    setNotification(null);
    try {
      await submitSignature({
        participantToken: token,
        certType,
        password,
        p12File: certType === "P12" ? certFile || undefined : undefined,
        jksFile: certType === "JKS" ? certFile || undefined : undefined,
        showSignature: false,
        pageNumber: (marks[0]?.page ?? 0) + 1,
        location,
        reason,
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
      setNotification({
        type: "success",
        message: t(
          "workflow.participant.submitSuccess",
          "Signature submitted successfully!",
        ),
      });
    } catch (err: unknown) {
      setNotification({
        type: "error",
        message: t(
          "workflow.participant.submitFailed",
          "Failed to submit signature: {{error}}",
          { error: await resolveToolErrorMessage(err) },
        ),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDecline = async () => {
    if (
      window.confirm(
        t(
          "workflow.participant.declineConfirm",
          "Are you sure you want to decline signing this document?",
        ),
      )
    ) {
      setNotification(null);
      try {
        await decline(token, "Declined by participant");
        setNotification({
          type: "success",
          message: t(
            "workflow.participant.declineSuccess",
            "You have declined this signing request.",
          ),
        });
      } catch (err: unknown) {
        setNotification({
          type: "error",
          message: t(
            "workflow.participant.declineFailed",
            "Failed to decline: {{error}}",
            {
              error: err instanceof Error ? err.message : String(err),
            },
          ),
        });
      }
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

  if (error) {
    return (
      <Alert
        icon={<Icon name="info" size={20} />}
        color="red"
        title={t("workflow.participant.errorTitle", "Error")}
      >
        {error}
      </Alert>
    );
  }

  if (!session || !participant) {
    return (
      <Alert icon={<Icon name="info" size={20} />} color="orange">
        {t(
          "workflow.participant.sessionNotFound",
          "Session not found or access denied.",
        )}
      </Alert>
    );
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "SIGNED":
        return (
          <Badge color="green">
            {t("workflow.participant.statusSigned", "Signed")}
          </Badge>
        );
      case "DECLINED":
        return (
          <Badge color="red">
            {t("workflow.participant.statusDeclined", "Declined")}
          </Badge>
        );
      case "VIEWED":
        return (
          <Badge color="blue">
            {t("workflow.participant.statusViewed", "Viewed")}
          </Badge>
        );
      case "NOTIFIED":
        return (
          <Badge color="yellow">
            {t("workflow.participant.statusNotified", "Notified")}
          </Badge>
        );
      case "PENDING":
        return (
          <Badge color="gray">
            {t("workflow.participant.statusPending", "Pending")}
          </Badge>
        );
      default:
        return <Badge>{status}</Badge>;
    }
  };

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
            disabled={!canSign || isSubmitting}
          />
        ) : (
          <Stack align="center" p="xl">
            <Loader />
          </Stack>
        )}
      </main>

      <aside className={styles.panel}>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <Text fw={600} size="lg" className={privateContentClassName}>
              {session.documentName}
            </Text>
            {getStatusBadge(participant.status)}
          </div>
          <Text size="sm" c="dimmed" className={privateContentClassName}>
            {t("workflow.participant.askedBy", "{{name}} asked you to sign", {
              name: session.ownerUsername,
            })}
          </Text>
          {session.message && (
            <p className={`${styles.message} ${privateContentClassName}`}>
              {session.message}
            </p>
          )}
          {session.dueDate && (
            <Text size="sm" c="dimmed">
              {t("workflow.participant.dueDate", "Due Date: {{date}}", {
                date: session.dueDate,
              })}
            </Text>
          )}
        </header>

        {notification && (
          <Alert
            icon={
              notification.type === "success" ? (
                <Icon name="circle-check" size={20} />
              ) : (
                <Icon name="info" size={20} />
              )
            }
            color={notification.type === "success" ? "green" : "red"}
            withCloseButton
            onClose={() => setNotification(null)}
          >
            {notification.message}
          </Alert>
        )}

        {canSign && (
          <>
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>
                {t("workflow.participant.yourSignature", "Your signature")}
              </h2>
              {stamp ? (
                <div
                  className={styles.stampCard}
                  data-testid="guest-signature-card"
                >
                  <span className={styles.stampPreview}>
                    <img
                      src={stamp.dataUrl}
                      alt=""
                      className={privateContentClassName}
                    />
                  </span>
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() => setCreating(true)}
                  >
                    {t("workflow.participant.changeSignature", "Change")}
                  </Button>
                </div>
              ) : (
                <Button
                  fullWidth
                  leftSection={<Icon name="pen-tool" size={16} />}
                  onClick={() => setCreating(true)}
                  data-testid="guest-create-signature"
                >
                  {t(
                    "workflow.participant.createSignature",
                    "Draw, type or upload",
                  )}
                </Button>
              )}
              <Text size="sm" c="dimmed" aria-live="polite">
                {!stamp
                  ? t(
                      "workflow.participant.signatureHint",
                      "Create your signature, then click the document where it goes.",
                    )
                  : marks.length === 0
                    ? t(
                        "workflow.participant.placeHint",
                        "Click the document to place it.",
                      )
                    : t(
                        "workflow.participant.placedCount",
                        "{{count}} placed. Drag to move, or use the corner to resize.",
                        { count: marks.length },
                      )}
              </Text>
            </section>

            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>
                {t("workflow.participant.howToSign", "How to sign")}
              </h2>
              <Select
                label={t(
                  "workflow.participant.certificateType",
                  "Certificate Type",
                )}
                value={certType}
                onChange={(value) => setCertType(value || "SERVER")}
                data={[
                  {
                    value: "SERVER",
                    label: t(
                      "workflow.participant.certTypeSignatureOnly",
                      "Signature only (no certificate)",
                    ),
                  },
                  {
                    value: "P12",
                    label: t(
                      "workflow.participant.certTypeP12",
                      "P12/PKCS12 Certificate",
                    ),
                  },
                  {
                    value: "JKS",
                    label: t(
                      "workflow.participant.certTypeJks",
                      "JKS Keystore",
                    ),
                  },
                ]}
                size="sm"
                data-testid="cert-type-select"
              />

              {certType !== "SERVER" && (
                <>
                  <FileInput
                    label={t(
                      "workflow.participant.certificateFile",
                      "Certificate File",
                    )}
                    placeholder={t(
                      "workflow.participant.certificateFilePlaceholder",
                      "Select certificate file",
                    )}
                    value={certFile}
                    className={privateContentClassName}
                    onChange={setCertFile}
                    accept=".p12,.pfx,.jks"
                    size="sm"
                    data-testid="cert-file-input"
                  />

                  <TextInput
                    label={t(
                      "workflow.participant.certificatePassword",
                      "Certificate Password",
                    )}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.currentTarget.value)}
                    size="sm"
                    data-testid="cert-password-input"
                  />

                  {certValidation.status === "validating" && (
                    <Text
                      size="sm"
                      c="dimmed"
                      data-testid="cert-validation-feedback"
                    >
                      {t(
                        "certSign.collab.participant.certValidating",
                        "Validating certificate...",
                      )}
                    </Text>
                  )}
                  {certValidation.status === "valid" && (
                    <Text
                      size="sm"
                      c="var(--color-green-dark)"
                      data-testid="cert-validation-feedback"
                    >
                      {t(
                        "certSign.collab.participant.certValid",
                        "✓ Certificate valid",
                      )}
                      {certValidation.notAfter
                        ? t(
                            "certSign.collab.participant.certValidUntil",
                            " until {{date}}",
                            {
                              date: new Date(
                                certValidation.notAfter,
                              ).toLocaleDateString(),
                            },
                          )
                        : ""}
                      {certValidation.subjectName && (
                        <PrivateContent>{` · ${certValidation.subjectName}`}</PrivateContent>
                      )}
                    </Text>
                  )}
                  {certValidation.status === "error" && (
                    <Text
                      size="sm"
                      c="var(--color-red-dark)"
                      data-testid="cert-validation-feedback"
                    >
                      {t(
                        "certSign.collab.participant.certInvalid",
                        "✗ {{error}}",
                        {
                          error: certValidation.message,
                        },
                      )}
                    </Text>
                  )}

                  <TextInput
                    label={t("workflow.participant.reason", "Reason")}
                    placeholder={t(
                      "workflow.participant.reasonPlaceholder",
                      "e.g., Document approval",
                    )}
                    value={reason}
                    className={privateContentClassName}
                    onChange={(e) => setReason(e.currentTarget.value)}
                    size="sm"
                  />
                  <TextInput
                    label={t("workflow.participant.location", "Location")}
                    placeholder={t(
                      "workflow.participant.locationPlaceholder",
                      "e.g., San Francisco, CA",
                    )}
                    value={location}
                    className={privateContentClassName}
                    onChange={(e) => setLocation(e.currentTarget.value)}
                    size="sm"
                  />
                </>
              )}
            </section>
          </>
        )}

        {participant.hasCompleted && (
          <Alert icon={<Icon name="circle-check" size={20} />} color="green">
            {participant.status === "SIGNED"
              ? t(
                  "workflow.participant.completedSigned",
                  "You have signed this document.",
                )
              : t(
                  "workflow.participant.completedDeclined",
                  "You have declined this document.",
                )}
          </Alert>
        )}

        {participant.isExpired && (
          <Alert icon={<Icon name="info" size={20} />} color="orange">
            {t(
              "workflow.participant.accessExpired",
              "Your access to this document has expired.",
            )}
          </Alert>
        )}

        <footer className={styles.footer}>
          {canSign && (
            <Button
              fullWidth
              leftSection={<Icon name="circle-check" size={20} />}
              onClick={handleSubmitSignature}
              loading={isSubmitting}
              disabled={isSubmitting || certValidation.status === "validating"}
              data-testid="submit-signature-button"
            >
              {t("workflow.participant.submitSignature", "Submit Signature")}
            </Button>
          )}
          <div className={styles.secondaryActions}>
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
            setStamp({
              dataUrl: created.dataUrl,
              aspect: await imageAspect(created.dataUrl),
            });
            setCreating(false);
          }}
          limits={NO_LIBRARY}
          showPhoneTab={false}
          showSaveOptions={false}
          existingLabels={[]}
        />
      )}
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
