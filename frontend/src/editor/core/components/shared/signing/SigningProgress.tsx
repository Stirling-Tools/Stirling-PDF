import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "@editor/ui/Avatar";
import { Collapsible } from "@editor/ui/Collapsible";
import type {
  ParticipantInfo,
  SigningParticipantPreview,
} from "@editor/types/signingSession";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface SigningProgressProps {
  participants: SigningParticipantPreview[];
  /** Shown under the list, such as a link to the signing order. */
  footer?: ReactNode;
}

/** One line of who has signed, opening to a list of everyone's status. */
export function SigningProgress({
  participants,
  footer,
}: SigningProgressProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const signed = participants.filter((p) => p.status === "SIGNED").length;
  const statusLabels: Record<ParticipantInfo["status"], string> = {
    SIGNED: t("sharedSign.filterSigned", "Signed"),
    DECLINED: t("certSign.declined", "Declined"),
    VIEWED: t("certSign.viewed", "Viewed"),
    NOTIFIED: t("signingDetail.notified", "Notified"),
    PENDING: t("certSign.pending", "Pending"),
  };

  return (
    <Collapsible
      open={open}
      onToggle={() => setOpen((value) => !value)}
      className="signing-progress"
      header={
        <span className="signing-progress__head">
          <span className="signing-progress__avatars" aria-hidden="true">
            {participants.slice(0, 4).map((participant) => (
              <span
                key={participant.id}
                className="signing-progress__avatar"
                data-status={participant.status}
              >
                <Avatar
                  name={participant.name}
                  size="xs"
                  tone="neutral"
                  className={privateContentClassName}
                />
              </span>
            ))}
          </span>
          {t("signingDetail.signedOfTotal", "{{signed}} of {{total}} signed", {
            signed,
            total: participants.length,
          })}
        </span>
      }
    >
      <ul
        className="signing-progress__list"
        aria-label={t(
          "certSign.collab.sessionDetail.participants",
          "Participants",
        )}
      >
        {participants.map((participant) => (
          <li key={participant.id} data-status={participant.status}>
            <span className={privateContentClassName}>{participant.name}</span>
            <span className="signing-progress__status">
              {statusLabels[participant.status]}
            </span>
          </li>
        ))}
      </ul>
      {footer}
    </Collapsible>
  );
}
