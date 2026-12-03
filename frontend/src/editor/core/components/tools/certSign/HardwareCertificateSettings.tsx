import { useState } from "react";
import { Alert, Skeleton, Stack } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import {
  useHardwareKeyFlow,
  type CardReadResult,
} from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import { alert } from "@editor/components/toast";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import KeyWaitIndicator from "@editor/components/tools/certSign/KeyWaitIndicator";
import PinForm from "@editor/components/tools/certSign/PinForm";
import SignerCard from "@editor/components/tools/certSign/SignerCard";
import SignerPicker from "@editor/components/tools/certSign/SignerPicker";
import CardReadModal from "@editor/components/tools/certSign/CardReadModal";
import {
  identityFromCert,
  identityFromRecent,
} from "@editor/components/tools/certSign/SignerIdentity";
import "@editor/components/tools/certSign/SignerCard.css";
import "@editor/components/tools/certSign/SignerPicker.css";

interface HardwareCertificateSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
  onChosenCertificateChange?: (cert: HardwareCertificateInfo | null) => void;
}

const HardwareCertificateSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  onChosenCertificateChange,
}: HardwareCertificateSettingsProps) => {
  const { t } = useTranslation();
  const flow = useHardwareKeyFlow({
    parameters,
    onParameterChange,
    disabled,
    onChosenCertificateChange,
  });
  const [cardRead, setCardRead] = useState<{ locate: boolean } | null>(null);
  const openCardRead = (locate = false) => setCardRead({ locate });

  const cardReadDone = ({ found, added }: CardReadResult & { ok: true }) => {
    setCardRead(null);
    if (added > 0) return;
    alert({
      alertType: "warning",
      title: t("certSign.signer.noNewIds", "No new IDs found"),
      body:
        found === 0
          ? t("certSign.signer.noneOnKey", "No IDs on this key.")
          : t(
              "certSign.signer.alreadyListed",
              "Its IDs are already in your list.",
            ),
    });
  };

  const unlockError = (path: string | null) =>
    flow.unlock.path === path && flow.tokenError === path
      ? t(
          "certSign.signer.tokenError",
          "Couldn't unlock your key. Check the PIN and that the key is inserted, then try again.",
        )
      : undefined;

  const yourKey = t("certSign.signer.yourKey", "your key");
  const pinForm = (device: string, path: string, onSubmit: () => void) => (
    <PinForm
      key={path}
      label={t("certSign.signer.pinFor", "PIN for {{device}}", { device })}
      value={parameters.password}
      onChange={flow.setPin}
      onSubmit={onSubmit}
      submitting={flow.unlock.submitting && flow.unlock.path === path}
      error={unlockError(path)}
      focusRequested={flow.pinFocusPending}
      onFocused={flow.pinFocused}
      disabled={disabled}
    />
  );

  const errorNote = (message: string, onRetry: () => void) => (
    <Alert color="red" variant="light" role="alert">
      <Stack gap="xs" align="flex-start">
        {message}
        <Button
          variant="secondary"
          size="sm"
          onClick={onRetry}
          disabled={disabled}
        >
          {t("certSign.signer.tryAgain", "Try again")}
        </Button>
      </Stack>
    </Alert>
  );

  const keyNotListed = flow.pkcs11Supported &&
    flow.phase !== "noDriver" &&
    !(flow.noDriver && flow.noSoftwareShown) && (
      <button
        type="button"
        className="signer-link"
        onClick={() => (flow.noDriver ? flow.showNoSoftware() : openCardRead())}
        disabled={disabled}
        data-testid="signer-key-not-listed"
      >
        {t("certSign.signer.keyNotListed", "Key not listed?")}
      </button>
    );
  const cancel = flow.card && flow.pickerOpen && (
    <button
      type="button"
      className="signer-link"
      onClick={flow.closePicker}
      disabled={disabled}
    >
      {t("certSign.signer.cancel", "Cancel")}
    </button>
  );
  const footerLinks = (keyNotListed || cancel) && (
    <div className="signer-picker-foot">
      {keyNotListed || <span />}
      {cancel}
    </div>
  );

  const picker = (
    <SignerPicker
      entries={flow.entries}
      onChoose={flow.choose}
      onForget={flow.forget}
      onRefresh={flow.refresh}
      refreshing={flow.storeLoading}
      disabled={disabled}
      links={keyNotListed}
      endLink={cancel}
    />
  );

  const waiting = (
    <Stack gap="xs" className="signer-wait">
      <KeyWaitIndicator
        icon="key-round"
        title={t(
          "certSign.signer.waitTitle",
          "Insert your security key or smart card",
        )}
        hint={
          flow.stillWaiting
            ? t(
                "certSign.signer.stillWaiting",
                "Still not found? Check it's pushed all the way in.",
              )
            : t(
                "certSign.signer.waitHint",
                "Your IDs appear here by themselves.",
              )
        }
        resting={flow.stillWaiting}
        action={
          flow.stillWaiting && (
            <Button variant="secondary" size="sm" onClick={flow.retryWaiting}>
              {t("certSign.signer.checkAgain", "Check again")}
            </Button>
          )
        }
      />
      {footerLinks}
    </Stack>
  );

  const noSoftware = (
    <Stack gap="xs">
      <div className="signer-card" data-testid="signer-no-software">
        <Stack gap={4}>
          <span className="signer-name">
            {t(
              "certSign.signer.needsSoftwareTitle",
              "Your key needs its software",
            )}
          </span>
          <p className="signer-note">
            {t(
              "certSign.signer.needsSoftwareBody",
              "Install the app from its maker, then check again.",
            )}
          </p>
        </Stack>
        <div className="signer-picker-foot">
          <Button
            variant="secondary"
            size="sm"
            onClick={flow.retryCapabilities}
            disabled={disabled}
          >
            {t("certSign.signer.checkAgain", "Check again")}
          </Button>
          <button
            type="button"
            className="signer-link"
            onClick={() => openCardRead(true)}
            disabled={disabled}
            data-testid="signer-locate"
          >
            {t("certSign.signer.locate", "Already installed? Locate it")}
          </button>
        </div>
      </div>
    </Stack>
  );

  const unlockCard = (
    <Stack gap="xs" className="signer-wait" data-testid="signer-unlock-card">
      <KeyWaitIndicator
        icon="key-round"
        title={t(
          "certSign.signer.unlockTitle",
          "Unlock your security key or smart card",
        )}
        hint={t(
          "certSign.signer.unlockHint",
          "Enter its PIN to see the IDs on it.",
        )}
        resting
        action={
          <Button
            variant="primary"
            size="sm"
            onClick={() => openCardRead()}
            disabled={disabled}
            data-testid="signer-enter-pin"
          >
            {t("certSign.signer.enterPin", "Enter PIN")}
          </Button>
        }
      />
    </Stack>
  );

  const cardView = () => {
    const card = flow.card;
    if (!card) return null;
    const identity = card.cert
      ? identityFromCert(card.cert)
      : identityFromRecent(card.target);
    const isToken = card.target.source === "PKCS11";
    let footer = null;
    if (card.status === "locked" && isToken) {
      footer = pinForm(
        card.pinDevice || yourKey,
        flow.activePath,
        flow.unlockCard,
      );
    } else if (card.status === "ready" && flow.firstUseHint) {
      footer = (
        <p className="signer-note" data-testid="signer-first-use">
          {flow.osStoreKind === "MACOS_KEYCHAIN"
            ? t(
                "certSign.signer.keepPluggedMac",
                "Keep it plugged in. Your Mac asks for its PIN when you sign.",
              )
            : t(
                "certSign.signer.keepPluggedWindows",
                "Keep it plugged in. Windows asks for its PIN when you sign.",
              )}
        </p>
      );
    }
    return (
      <SignerCard
        identity={identity}
        status={card.status}
        onChange={flow.openPicker}
        onRetry={flow.retryWaiting}
        stillWaiting={flow.stillWaiting}
        manualOnly={isToken && flow.tokenError !== null}
        footer={footer}
        settle={flow.settle}
        disabled={disabled}
      />
    );
  };

  let main;
  switch (flow.phase) {
    case "capsFailed":
      main = errorNote(
        t("certSign.signer.capsError", "Couldn't check this device for keys."),
        flow.retryCapabilities,
      );
      break;
    case "checking":
      main = (
        <div aria-busy data-testid="signer-checking">
          <Skeleton height={56} radius="md" />
        </div>
      );
      break;
    case "readError":
      main = (
        <Stack gap="sm">
          {errorNote(
            t("certSign.signer.listError", "Couldn't read your IDs."),
            flow.refresh,
          )}
          {keyNotListed}
        </Stack>
      );
      break;
    case "card":
      main = (
        <Stack gap="sm">
          {cardView()}
          {flow.autoChosen && keyNotListed}
          {flow.expiredWithAlternatives && picker}
        </Stack>
      );
      break;
    case "noDriver":
      main = noSoftware;
      break;
    case "waiting":
      main = waiting;
      break;
    case "unlockCard":
      main = unlockCard;
      break;
    default:
      main = (
        <Stack gap="sm">
          {flow.storeError &&
            errorNote(
              t("certSign.signer.listError", "Couldn't read your IDs."),
              flow.refresh,
            )}
          {picker}
          {flow.noSoftwareShown && flow.noDriver && noSoftware}
        </Stack>
      );
  }

  return (
    <Stack gap="sm" data-phase={flow.phase} data-testid="signer-step">
      {main}
      {cardRead && (
        <CardReadModal
          onClose={() => setCardRead(null)}
          libraries={flow.libraries}
          locate={cardRead.locate}
          slot={parameters.pkcs11Slot}
          onSlotChange={flow.setSlot}
          onRead={flow.readCard}
          onReadDone={cardReadDone}
        />
      )}
    </Stack>
  );
};

export default HardwareCertificateSettings;
