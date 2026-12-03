import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import KeyWaitIndicator from "@editor/components/tools/certSign/KeyWaitIndicator";
import {
  SignerAvatar,
  SignerIdentityRow,
  type SignerIdentity,
} from "@editor/components/tools/certSign/SignerIdentity";
import {
  insertPrompt,
  keyIcon,
} from "@editor/components/tools/certSign/deviceCertificates";
import type { SignerStatus } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import "@editor/components/tools/certSign/SignerCard.css";

interface SignerCardProps {
  identity: SignerIdentity;
  status: SignerStatus;
  onChange: () => void;
  /** Absent only: look for the key now rather than wait for the next poll. */
  onRetry: () => void;
  /** Absent for over two minutes: polling stopped, so say what else to check. */
  stillWaiting?: boolean;
  /** Polling cannot see this key (a token read only with its PIN), so the retry is the only way. */
  manualOnly?: boolean;
  /** The PIN form for a locked key, or a note under a ready one. */
  footer?: ReactNode;
  shake?: number;
  settle?: number;
  disabled?: boolean;
}

/**
 * The ID that will sign. checking: looking for it on the device. ready: found and selected.
 * absent: the device holding it is not connected. locked: needs its PIN before it can sign.
 * expired: found, but it can no longer sign.
 */
const SignerCard = ({
  identity,
  status,
  onChange,
  onRetry,
  stillWaiting = false,
  manualOnly = false,
  footer,
  shake = 0,
  settle = 0,
  disabled = false,
}: SignerCardProps) => {
  const { t } = useTranslation();
  const prompt = insertPrompt(identity);
  const insertText =
    prompt.kind === "named"
      ? t("certSign.signer.insertNamed", "Insert your {{device}}", {
          device: prompt.device,
        })
      : prompt.kind === "smartCard"
        ? t("certSign.signer.insertCard", "Insert your smart card")
        : t("certSign.signer.insertKey", "Insert your security key");

  // An expired ID cannot sign, so changing it is the next step, not a side link.
  const expired = status === "expired";
  const change = expired ? undefined : (
    <button
      type="button"
      className="signer-change"
      onClick={onChange}
      disabled={disabled}
      data-testid="signer-change"
    >
      {t("certSign.signer.change", "Change")}
    </button>
  );

  return (
    <div
      className="signer-card"
      data-status={status}
      data-testid="signer-card"
      aria-busy={status === "checking"}
    >
      <SignerIdentityRow
        identity={identity}
        action={change}
        avatar={
          <SignerAvatar
            identity={identity}
            state={status === "checking" ? "busy" : "idle"}
            muted={status === "absent"}
            shake={shake}
            settle={settle}
          />
        }
      />
      {status === "absent" && (
        <div className="signer-foot">
          <KeyWaitIndicator
            variant="compact"
            icon={keyIcon(identity)}
            title={insertText}
            hint={
              stillWaiting
                ? t(
                    "certSign.signer.stillWaiting",
                    "Still not found? Check it's pushed all the way in.",
                  )
                : undefined
            }
            resting={stillWaiting}
            action={
              (stillWaiting || manualOnly) && (
                <ActionIcon
                  variant="quiet"
                  size="sm"
                  aria-label={t("certSign.signer.checkAgain", "Check again")}
                  title={t("certSign.signer.checkAgain", "Check again")}
                  onClick={onRetry}
                  disabled={disabled}
                >
                  <Icon name="refresh-cw" size={14} />
                </ActionIcon>
              )
            }
          />
        </div>
      )}
      {expired && (
        <div className="signer-foot">
          <Button
            variant="secondary"
            size="sm"
            onClick={onChange}
            disabled={disabled}
            data-testid="signer-change"
          >
            {t("certSign.signer.change", "Change")}
          </Button>
        </div>
      )}
      {footer && <div className="signer-foot">{footer}</div>}
    </div>
  );
};

export default SignerCard;
