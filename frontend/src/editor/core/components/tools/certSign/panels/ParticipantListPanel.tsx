import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Avatar } from "@editor/ui/Avatar";
import { Icon } from "@editor/ui/Icon";
import type {
  ParticipantInfo,
  SigningParticipantPreview,
} from "@editor/types/signingSession";
import { getFileColor } from "@editor/utils/fileColors";
import {
  PLACED_KINDS,
  recipientForParticipant,
  type RequestRecipient,
  type SigningRequirements,
} from "@editor/utils/signingRequirements";
import "@editor/components/shared/signing/signingDetail.css";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

type Participant = SigningParticipantPreview & {
  email?: string;
  userId?: number;
};

interface ParticipantListPanelProps {
  participants: Participant[];
  finalized: boolean;
  /** What the requester asked of each person, when it is known. */
  requirements?: SigningRequirements | null;
  onRemove?: (participantId: number) => void;
  disabled?: boolean;
}

/** One line per person: their place in the order, what they were asked for and where they are. */
export const ParticipantListPanel: React.FC<ParticipantListPanelProps> = ({
  participants,
  finalized,
  requirements = null,
  onRemove,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const statusLabels: Record<ParticipantInfo["status"], string> = {
    SIGNED: t("sharedSign.filterSigned", "Signed"),
    DECLINED: t("certSign.declined", "Declined"),
    VIEWED: t("certSign.viewed", "Viewed"),
    NOTIFIED: t("signingDetail.notified", "Notified"),
    PENDING: t("certSign.pending", "Pending"),
  };
  const ordered = Boolean(requirements?.ordered);
  // In order, only the first person who hasn't acted can sign now.
  const next = ordered
    ? participants.find((p) => p.status !== "SIGNED" && p.status !== "DECLINED")
    : undefined;

  const ask = (recipient: RequestRecipient | undefined) => {
    if (!recipient || !requirements) return null;
    if (recipient.role === "approver")
      return t("signingDetail.askApprove", "Approves");
    if (recipient.role === "copy") return t("signingDetail.askCopy", "Copy");
    const boxes = requirements.fields.filter(
      (f) => f.recipientKey === recipient.key && PLACED_KINDS.includes(f.kind),
    ).length;
    const level =
      recipient.level === "drawn"
        ? t("signingDetail.askDrawn", "Signature")
        : recipient.level === "certificate"
          ? t("signingDetail.askCertificate", "Certificate")
          : t("signingDetail.askBoth", "Signature + certificate");
    return boxes > 0
      ? t("signingDetail.askWithBoxes", "{{level}} · {{count}} boxes", {
          level,
          count: boxes,
        })
      : level;
  };

  return (
    <ul
      className="signing-participants"
      aria-label={t(
        "certSign.collab.sessionDetail.participants",
        "Participants",
      )}
    >
      {participants.map((participant, participantIndex) => {
        const isSigned = participant.status === "SIGNED";
        const isDeclined = participant.status === "DECLINED";
        const isNext = participant === next && !finalized;
        const name = participant.name || participant.email || "";
        const recipient = requirements
          ? recipientForParticipant(requirements, participant)
          : undefined;
        const asked = ask(recipient);
        return (
          <li
            className="signing-participant"
            key={participant.id}
            data-status={participant.status}
            data-next={isNext || undefined}
          >
            {ordered ? (
              <span className="signing-participant__order" aria-hidden="true">
                {isSigned ? (
                  <Icon name="check" size={14} />
                ) : (
                  participantIndex + 1
                )}
              </span>
            ) : (
              <Avatar
                name={name}
                size="xs"
                tone="neutral"
                className={privateContentClassName}
              />
            )}
            <div className="signing-participant__identity">
              <strong
                className={privateContentClassName}
                title={participant.email}
              >
                {name}
              </strong>
              {asked && (
                <span className="signing-participant__ask">{asked}</span>
              )}
            </div>
            {participant.wetSignatures?.length ? (
              <span
                className="signing-participant__color"
                style={{ backgroundColor: getFileColor(participantIndex) }}
                aria-hidden="true"
              />
            ) : null}
            <span className="signing-participant__status">
              {isNext
                ? t("signingDetail.statusNext", "Next")
                : statusLabels[participant.status]}
            </span>
            {onRemove && !finalized && !isSigned && !isDeclined && (
              <ActionIcon
                size="sm"
                variant="tertiary"
                accent="danger"
                disabled={disabled}
                onClick={() => onRemove(participant.id)}
                aria-label={t("signingDetail.removePerson", "Remove {{name}}", {
                  name,
                })}
              >
                <Icon name="x" size={16} />
              </ActionIcon>
            )}
          </li>
        );
      })}
    </ul>
  );
};
