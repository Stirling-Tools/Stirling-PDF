import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Avatar } from "@editor/ui/Avatar";
import { Icon } from "@editor/ui/Icon";
import { StatusBadge } from "@editor/ui/StatusBadge";
import type {
  DeviceSignatureState,
  ParticipantInfo,
  SigningParticipantPreview,
} from "@editor/types/signingSession";
import { getFileColor } from "@editor/utils/fileColors";
import "@editor/components/shared/signing/signingDetail.css";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface ParticipantListPanelProps {
  participants: (SigningParticipantPreview & { email?: string })[];
  finalized: boolean;
  onRemove?: (participantId: number) => void;
  disabled?: boolean;
}

export const ParticipantListPanel: React.FC<ParticipantListPanelProps> = ({
  participants,
  finalized,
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
  const deviceLabels: Record<DeviceSignatureState, string> = {
    DECLARED: t("signingDetail.deviceSigner", "Signs on their device"),
    PENDING: t("signingDetail.deviceSigner", "Signs on their device"),
    OMITTED: t("signingDetail.deviceOmitted", "Device signature not included"),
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
        const device = isSigned ? participant.deviceSignature : null;
        const name = participant.name || participant.email || "";
        return (
          <li className="signing-participant" key={participant.id}>
            <Avatar
              name={name}
              size="sm"
              tone="neutral"
              className={privateContentClassName}
            />
            <div className="signing-participant__identity">
              <strong className={privateContentClassName}>{name}</strong>
              {participant.email && participant.email !== name && (
                <span
                  className={`signing-participant__email ${privateContentClassName}`}
                >
                  {participant.email}
                </span>
              )}
              <StatusBadge
                tone={
                  isDeclined
                    ? "danger"
                    : isSigned && !device
                      ? "success"
                      : "neutral"
                }
                size="sm"
              >
                {device
                  ? deviceLabels[device]
                  : statusLabels[participant.status]}
              </StatusBadge>
            </div>
            {participant.wetSignatures?.length ? (
              <span
                className="signing-participant__color"
                style={{ backgroundColor: getFileColor(participantIndex) }}
                aria-hidden="true"
              />
            ) : null}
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
