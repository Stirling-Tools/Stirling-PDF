import { useState, useEffect, useMemo } from "react";
import { showSigningDebug } from "@editor/components/shared/signing/SigningDebugPanel";
import { useTranslation } from "react-i18next";
import { Stack, Text, Group, Modal } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Tooltip } from "@editor/ui/Tooltip";
import { StatusBadge } from "@editor/ui/StatusBadge";
import { ProgressBar } from "@editor/ui/ProgressBar";
import { SigningSessionHeader } from "@editor/components/shared/signing/SigningSessionHeader";
import { alert } from "@editor/components/toast";
import { Icon } from "@editor/ui/Icon";
import { ParticipantListPanel } from "@editor/components/tools/certSign/panels/ParticipantListPanel";
import { SessionActionsPanel } from "@editor/components/tools/certSign/panels/SessionActionsPanel";
import { AddParticipantsFlow } from "@editor/components/tools/certSign/modals/AddParticipantsFlow";
import type { SigningDetailData } from "@editor/hooks/signing/useSigningSessionController";
import type { SessionDetail } from "@editor/types/signingSession";
import { Banner } from "@editor/ui/Banner";
import {
  expiresAt,
  loadSigningRequirements,
  type SigningRequirements,
} from "@editor/utils/signingRequirements";
import { SessionDebugPanel } from "@editor/components/shared/signing/SessionDebugPanel";
import { PlaceholderAction } from "@editor/components/shared/signing/PlaceholderAction";

interface SessionDetailPanelProps {
  data: SigningDetailData;
}

/** Sidebar controls for an owned signing session (status, participants, actions); the document + read-only overlays render in the main Viewer. */
export const SessionDetailPanel = ({ data }: SessionDetailPanelProps) => {
  const { t } = useTranslation();
  const {
    session: liveSession,
    onFinalize,
    onLoadSignedPdf,
    onAddParticipants,
    onRemoveParticipant,
    onDelete,
    onRefresh,
  } = data;

  const [debugSession, setDebugSession] = useState<SessionDetail | null>(null);
  // Undefined while the requester's own settings are shown.
  const [debugRequirements, setDebugRequirements] = useState<
    SigningRequirements | null | undefined
  >(undefined);
  const [debugExpired, setDebugExpired] = useState<boolean | null>(null);
  const session = debugSession ?? liveSession;
  const storedRequirements = useMemo(
    () => loadSigningRequirements(liveSession.documentName),
    [liveSession.documentName],
  );
  const requirements =
    debugRequirements === undefined ? storedRequirements : debugRequirements;
  const expiry = requirements
    ? expiresAt(requirements, session.createdAt)
    : null;
  const expired =
    debugExpired ?? (expiry !== null && Date.now() > expiry.getTime());
  const declined = session.participants.filter((p) => p.status === "DECLINED");

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [addParticipantsModalOpen, setAddParticipantsModalOpen] =
    useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const signedCount = session.participants.filter(
    (p) => p.status === "SIGNED",
  ).length;
  const busy = finalizing || deleting || loadingPdf;

  // Auto-refresh every 30 seconds while the session is active.
  useEffect(() => {
    if (session.finalized) return;
    const interval = setInterval(() => {
      onRefresh();
    }, 30000);
    return () => clearInterval(interval);
  }, [session.finalized, onRefresh]);

  const handleAddParticipants = async (
    userIds: number[],
    guestEmails: string[],
    defaultReason?: string,
  ) => {
    try {
      await onAddParticipants(userIds, guestEmails, defaultReason);
      alert({
        alertType: "success",
        title: t("success"),
        body: t(
          "certSign.collab.sessionDetail.participantsAdded",
          "Participants added successfully",
        ),
      });
    } catch (error) {
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t(
          "certSign.collab.sessionDetail.addParticipantsError",
          "Failed to add participants",
        ),
      });
      throw error; // Re-throw so the modal can handle its loading state
    }
  };

  const handleRemoveParticipant = async (participantId: number) => {
    try {
      await onRemoveParticipant(participantId);
      alert({
        alertType: "success",
        title: t("success"),
        body: t(
          "certSign.collab.sessionDetail.participantRemoved",
          "Participant removed",
        ),
      });
    } catch (_error) {
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t(
          "certSign.collab.sessionDetail.removeParticipantError",
          "Failed to remove participant",
        ),
      });
    }
  };

  const handleFinalize = async () => {
    setFinalizing(true);
    try {
      await onFinalize();
    } catch (_error) {
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t(
          "certSign.collab.sessionDetail.finalizeError",
          "Failed to finalize session",
        ),
      });
    } finally {
      setFinalizing(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await onDelete();
      setDeleteModalOpen(false);
    } catch (_error) {
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t(
          "certSign.collab.sessionDetail.deleteError",
          "Failed to delete session",
        ),
      });
      setDeleting(false);
    }
  };

  const handleLoadSignedPdf = async () => {
    setLoadingPdf(true);
    try {
      await onLoadSignedPdf();
    } catch (_error) {
      alert({
        alertType: "error",
        title: t("common.error"),
        body: t(
          "certSign.collab.sessionDetail.loadPdfError",
          "Failed to load signed PDF",
        ),
      });
    } finally {
      setLoadingPdf(false);
    }
  };

  return (
    <div className="signing-detail">
      <div className="signing-detail__body">
        <SigningSessionHeader
          documentName={session.documentName}
          owner={session.ownerEmail}
          createdAt={session.createdAt}
          dueDate={session.dueDate}
          message={session.message}
          status={
            <StatusBadge
              tone={
                session.finalized ? "success" : expired ? "neutral" : "info"
              }
            >
              {session.finalized
                ? t("certSign.collab.sessionList.finalized", "Finalized")
                : expired
                  ? t("signingDetail.statusExpired", "Expired")
                  : t("certSign.collab.sessionList.active", "Active")}
            </StatusBadge>
          }
          actions={
            !session.finalized && (
              <Tooltip
                content={t(
                  "certSign.collab.sessionDetail.deleteSession",
                  "Delete Session",
                )}
              >
                <ActionIcon
                  variant="tertiary"
                  accent="neutral"
                  aria-label={t(
                    "certSign.collab.sessionDetail.deleteSession",
                    "Delete Session",
                  )}
                  disabled={busy}
                  onClick={() => setDeleteModalOpen(true)}
                >
                  <Icon name="trash" size={18} />
                </ActionIcon>
              </Tooltip>
            )
          }
        />
        {requirements && (
          <ul
            className="signing-session__settings"
            aria-label={t("signingDetail.settings", "Request settings")}
          >
            <li>
              <Icon name={requirements.ordered ? "list" : "users"} size={12} />
              {requirements.ordered
                ? t("signingDetail.inOrder", "In order")
                : t("signingDetail.anyOrder", "Any order")}
            </li>
            {(expiry || expired) && (
              <li>
                <Icon name="clock" size={12} />
                {expiry
                  ? t(
                      expired
                        ? "signingDetail.expiredOnDate"
                        : "signingDetail.expiresOn",
                      expired ? "Expired {{date}}" : "Expires {{date}}",
                      { date: expiry.toLocaleDateString() },
                    )
                  : t("signingDetail.statusExpired", "Expired")}
              </li>
            )}
            {requirements.options.reminderDays !== null && (
              <li>
                <Icon name="bell" size={12} />
                {t(
                  "signingDetail.remindersEvery",
                  "Reminders every {{count}} days",
                  { count: requirements.options.reminderDays },
                )}
              </li>
            )}
            {requirements.options.accessCode && (
              <li>
                <Icon name="key" size={12} />
                {t("signingDetail.accessCode", "Access code")}
              </li>
            )}
            {requirements.options.consent && (
              <li>
                <Icon name="shield-check" size={12} />
                {t("signingDetail.consent", "Consent")}
              </li>
            )}
          </ul>
        )}
        {!session.finalized && expired && (
          <Banner
            tone="warning"
            icon={<Icon name="clock" size={18} />}
            title={t("signingDetail.expiredTitle", "This request has expired")}
            description={t(
              "signingDetail.ownerExpiredBody",
              "No one can sign it now. Extend the expiry to reopen it, or finalize with the signatures you have.",
            )}
          />
        )}
        {!session.finalized && declined.length > 0 && (
          <Banner
            tone="danger"
            icon={<Icon name="circle-alert" size={18} />}
            title={t("signingDetail.declinedTitle", "{{names}} declined", {
              names: declined.map((p) => p.name || p.email).join(", "),
            })}
            description={t(
              "signingDetail.declinedBody",
              "Ask someone else to sign in their place, or finalize without them.",
            )}
            action={
              <PlaceholderAction
                label={t("signWorkspace.placeholder.reassign", "Reassign")}
                icon="user-plus"
                description={t(
                  "signWorkspace.placeholder.ownerReassignBody",
                  "Sends the request to someone else in place of the person who declined. They see who they're replacing.",
                )}
              />
            }
          />
        )}
        <section className="signing-detail__section signing-session__progress">
          <div className="signing-detail__heading">
            <h3>
              {t("certSign.collab.sessionDetail.participants", "Participants")}
              <span className="signing-session__count">
                {t(
                  "signingDetail.signedOfTotal",
                  "{{signed}} of {{total}} signed",
                  { signed: signedCount, total: session.participants.length },
                )}
              </span>
            </h3>
            {!session.finalized && (
              <Button
                size="sm"
                variant="tertiary"
                leftSection={<Icon name="plus" size={16} />}
                disabled={busy}
                onClick={() => setAddParticipantsModalOpen(true)}
              >
                {t("signingDetail.addPeople", "Add")}
              </Button>
            )}
          </div>
          <ProgressBar
            value={
              session.participants.length
                ? signedCount / session.participants.length
                : 0
            }
            label={t("signingDetail.progress", "Signature progress")}
          />
          <ParticipantListPanel
            participants={session.participants}
            finalized={session.finalized}
            requirements={requirements}
            onRemove={handleRemoveParticipant}
            disabled={busy}
          />
        </section>
      </div>
      <footer className="signing-detail__footer">
        {data.onOpenMyRequest && !session.finalized && (
          <Button onClick={data.onOpenMyRequest} disabled={busy} fullWidth>
            {t("signingDetail.signMyRequest", "Sign this document")}
          </Button>
        )}
        <SessionActionsPanel
          session={session}
          onFinalize={handleFinalize}
          onLoadSignedPdf={handleLoadSignedPdf}
          finalizing={finalizing}
          loadingPdf={loadingPdf}
          disabled={busy}
        />
      </footer>
      {showSigningDebug() && (
        <SessionDebugPanel
          session={session}
          requirements={requirements}
          expired={expired}
          overridden={
            debugSession !== null ||
            debugRequirements !== undefined ||
            debugExpired !== null
          }
          onSessionChange={setDebugSession}
          onRequirementsChange={setDebugRequirements}
          onExpiredChange={setDebugExpired}
          onReset={() => {
            setDebugSession(null);
            setDebugRequirements(undefined);
            setDebugExpired(null);
          }}
        />
      )}
      <AddParticipantsFlow
        opened={addParticipantsModalOpen}
        onClose={() => setAddParticipantsModalOpen(false)}
        onSubmit={handleAddParticipants}
      />

      <Modal
        opened={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title={t(
          "certSign.collab.sessionDetail.deleteSession",
          "Delete Session",
        )}
      >
        <Stack gap="md">
          <Text>
            {t(
              "certSign.collab.sessionDetail.deleteConfirm",
              "Are you sure? This cannot be undone.",
            )}
          </Text>
          <Group justify="flex-end">
            <Button
              variant="tertiary"
              onClick={() => setDeleteModalOpen(false)}
            >
              {t("cancel", "Cancel")}
            </Button>
            <Button accent="danger" onClick={handleDelete} loading={deleting}>
              {t("delete", "Delete")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </div>
  );
};

export default SessionDetailPanel;
