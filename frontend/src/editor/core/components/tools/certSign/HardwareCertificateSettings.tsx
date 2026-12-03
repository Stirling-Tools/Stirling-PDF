import { useState } from "react";
import { Alert, Skeleton, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import {
  useHardwareKeyFlow,
  type PinProblem,
} from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import KeyWaitIndicator from "@editor/components/tools/certSign/KeyWaitIndicator";
import PinForm from "@editor/components/tools/certSign/PinForm";
import SignerCard from "@editor/components/tools/certSign/SignerCard";
import SignerPicker from "@editor/components/tools/certSign/SignerPicker";
import TokenAdvanced from "@editor/components/tools/certSign/TokenAdvanced";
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
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [locate, setLocate] = useState(false);

  const pinProblemText = (problem: PinProblem | null) => {
    switch (problem) {
      case "PIN_INCORRECT":
        return t(
          "certSign.signer.wrongPin",
          "Wrong PIN. Too many tries lock the key.",
        );
      case "PIN_COUNT_LOW":
        return t(
          "certSign.signer.pinCountLow",
          "Wrong PIN. Few tries left before the key locks.",
        );
      case "PIN_FINAL_TRY":
        return t(
          "certSign.signer.pinFinalTry",
          "Wrong PIN. One more locks the key.",
        );
      case "PIN_LOCKED":
        return t(
          "certSign.signer.pinLocked",
          "This key is locked. Unlock it with its admin tool, then try again.",
        );
      default:
        return undefined;
    }
  };
  const unlockError = (path: string | null) => {
    if (flow.unlock.path !== path) return undefined;
    return (
      pinProblemText(flow.unlock.problem) ??
      (flow.tokenError === path
        ? t(
            "certSign.signer.tokenError",
            "Couldn't read your key. Check it's inserted, then try again.",
          )
        : undefined)
    );
  };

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

  /** For a PIN-pad reader: no field here, the reader asks; a rejected or failed unlock still shows. */
  const readerUnlock = (path: string, onUnlock: () => void) => (
    <Stack gap="xs" align="flex-start">
      <p className="signer-note">
        {t("certSign.signer.pinPad", "Enter the PIN on your card reader")}
      </p>
      {unlockError(path) && (
        <Text size="xs" c="var(--c-danger)" role="alert">
          {unlockError(path)}
        </Text>
      )}
      <Button
        variant="secondary"
        size="sm"
        onClick={onUnlock}
        loading={flow.unlock.submitting && flow.unlock.path === path}
        disabled={disabled}
      >
        {t("certSign.signer.unlock", "Unlock")}
      </Button>
    </Stack>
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

  const keyNotListed = flow.pkcs11Supported && !flow.tokensShown && (
    <button
      type="button"
      className="signer-link"
      onClick={flow.showTokens}
      disabled={disabled}
      data-testid="signer-key-not-listed"
    >
      {t("certSign.signer.keyNotListed", "Key not listed?")}
    </button>
  );
  const usingDriver = flow.tokensShown && flow.activePath && (
    <span className="signer-using">
      {t("certSign.signer.usingDriver", "Using {{driver}}", {
        driver: flow.activeDriverName,
      })}
      {" · "}
      <button
        type="button"
        className="signer-link"
        onClick={() => {
          setLocate(false);
          setAdvancedOpen((open) => !open);
        }}
        aria-expanded={advancedOpen}
        disabled={disabled}
        data-testid="signer-driver-change"
      >
        {t("certSign.signer.change", "Change")}
      </button>
    </span>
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
  const footerLinks = (keyNotListed || usingDriver || cancel) && (
    <div className="signer-picker-foot">
      {keyNotListed || usingDriver || <span />}
      {cancel}
    </div>
  );

  const picker = (
    <SignerPicker
      entries={flow.entries}
      lockedTokens={flow.lockedTokens}
      openLockedKey={flow.openLockedPath}
      onOpenLocked={flow.openLockedToken}
      renderUnlock={(token) =>
        token.pinPad
          ? readerUnlock(token.path, () => flow.unlockToken(token.key))
          : pinForm(yourKey, token.path, () => flow.unlockToken(token.key))
      }
      onChoose={flow.choose}
      onForget={flow.forget}
      onRefresh={flow.refresh}
      refreshing={flow.storeLoading}
      disabled={disabled}
      links={keyNotListed || usingDriver}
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
            onClick={() => {
              setLocate(true);
              setAdvancedOpen(true);
            }}
            disabled={disabled}
            data-testid="signer-locate"
          >
            {t("certSign.signer.locate", "Already installed? Locate it")}
          </button>
        </div>
      </div>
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
    if (card.status === "locked" && isToken && card.pinPad) {
      // Its IDs stay private until login, and the reader takes the PIN: open it from the reader.
      footer = readerUnlock(flow.activePath, flow.unlockCard);
    } else if (card.status === "locked" && isToken) {
      footer = pinForm(
        card.pinDevice || yourKey,
        flow.activePath,
        flow.unlockCard,
      );
    } else if (card.status === "ready" && card.pinPad) {
      footer = (
        <p className="signer-note">
          {t("certSign.signer.pinPad", "Enter the PIN on your card reader")}
        </p>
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
        shake={flow.unlock.attempt}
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
    default:
      main = (
        <Stack gap="sm">
          {flow.storeError &&
            errorNote(
              t("certSign.signer.listError", "Couldn't read your IDs."),
              flow.refresh,
            )}
          {picker}
          {flow.tokensShown && flow.noDriver && noSoftware}
        </Stack>
      );
  }

  const showAdvanced = advancedOpen && flow.phase !== "card";
  return (
    <Stack gap="sm" data-phase={flow.phase} data-testid="signer-step">
      {main}
      {showAdvanced && (
        <TokenAdvanced
          key="advanced"
          libraries={flow.libraries}
          detectedPaths={(flow.caps?.detectedLibraries ?? []).map(
            (l) => l.path,
          )}
          libraryPath={flow.activePath}
          slot={parameters.pkcs11Slot}
          locate={locate}
          onLibraryChange={flow.setDriver}
          onLibraryCommit={flow.commitDriver}
          onSlotChange={flow.setSlot}
          disabled={disabled}
        />
      )}
    </Stack>
  );
};

export default HardwareCertificateSettings;
