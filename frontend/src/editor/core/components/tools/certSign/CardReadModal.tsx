import { useState } from "react";
import { Group, NumberInput, Stack, Text, TextInput } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import { Modal } from "@editor/ui/Modal";
import PinForm from "@editor/components/tools/certSign/PinForm";
import { driverDisplayName } from "@editor/components/tools/certSign/deviceCertificates";
import type { CardReadResult } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import type { Pkcs11LibraryInfo } from "@editor/services/hardwareSigningService";
import "@editor/components/tools/certSign/SignerPicker.css";

interface CardReadModalProps {
  onClose: () => void;
  /** The card software found on this device, plus any located by hand before. */
  libraries: Pkcs11LibraryInfo[];
  /** Opened from "Locate it": start on the path field. */
  locate: boolean;
  slot?: number;
  onSlotChange: (slot: number | undefined) => void;
  onRead: (path: string, pin: string) => Promise<CardReadResult | null>;
  /** A read that went through; the modal is closed by the caller. */
  onReadDone: (result: CardReadResult & { ok: true }) => void;
}

/** What the user is holding, with the software named only where the name alone says nothing. */
export function cardSoftwareLabel(name: string, t: TFunction): string {
  if (/^yubikey/i.test(name)) return "YubiKey";
  return t("certSign.signer.smartCardVia", "Smart card ({{software}})", {
    software: name,
  });
}

/**
 * "Key not listed?": pick the card software, then type the key's PIN to list its IDs. Mount it
 * only while open: the PIN lives in its state and goes when it unmounts.
 */
const CardReadModal = ({
  onClose,
  libraries,
  locate,
  slot,
  onSlotChange,
  onRead,
  onReadDone,
}: CardReadModalProps) => {
  const { t } = useTranslation();
  const only = libraries.length === 1 && !locate ? libraries[0] : null;
  const [path, setPath] = useState<string | null>(only?.path ?? null);
  const [locating, setLocating] = useState(locate);
  const [locatedPath, setLocatedPath] = useState("");
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(slot !== undefined);

  const nameOf = (libraryPath: string) =>
    libraries.find((l) => l.path === libraryPath)?.name ??
    driverDisplayName(libraryPath);

  if (path === null) {
    return (
      <Modal
        open
        onClose={onClose}
        width="sm"
        title={
          locating
            ? t("certSign.signer.whereSoftware", "Where is your card software?")
            : t("certSign.signer.whichKey", "Which key is it?")
        }
        onBack={
          locating && libraries.length > 0
            ? () => setLocating(false)
            : undefined
        }
      >
        <Stack gap="sm" data-testid="card-read-software">
          {!locating && (
            <Stack gap={6}>
              {libraries.map((library) => (
                <Button
                  key={library.path}
                  variant="secondary"
                  fullWidth
                  justify="start"
                  leftSection={<Icon name="key-round" size={16} />}
                  onClick={() => setPath(library.path)}
                  data-testid="card-read-choice"
                >
                  {cardSoftwareLabel(library.name, t)}
                </Button>
              ))}
            </Stack>
          )}
          {locating ? (
            <form
              className="card-read-locate"
              onSubmit={(e) => {
                e.preventDefault();
                if (locatedPath.trim()) setPath(locatedPath.trim());
              }}
            >
              <TextInput
                size="sm"
                label={t("certSign.signer.softwarePath", "Card software path")}
                description={t(
                  "certSign.signer.softwarePathHint",
                  "The .dll, .so or .dylib file your key's maker installed.",
                )}
                value={locatedPath}
                data-autofocus
                onChange={(e) => setLocatedPath(e.currentTarget.value)}
                data-testid="signer-driver-path"
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={!locatedPath.trim()}
              >
                {t("certSign.signer.continue", "Continue")}
              </Button>
            </form>
          ) : (
            <button
              type="button"
              className="signer-link"
              onClick={() => setLocating(true)}
              data-testid="card-read-other"
            >
              {t("certSign.signer.otherLocation", "Other location…")}
            </button>
          )}
        </Stack>
      </Modal>
    );
  }

  const device = cardSoftwareLabel(nameOf(path), t);
  const submit = async () => {
    setSubmitting(true);
    setFailed(false);
    const result = await onRead(path, pin);
    if (result === null) return;
    setSubmitting(false);
    if (result.ok) onReadDone(result);
    else setFailed(true);
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={t("certSign.signer.enterPinFor", "Enter PIN for {{device}}", {
        device,
      })}
      onBack={
        only
          ? undefined
          : () => {
              setPath(null);
              setPin("");
              setFailed(false);
            }
      }
    >
      <Stack gap="sm" data-testid="card-read-pin">
        <Text size="sm" c="dimmed">
          {t(
            "certSign.signer.readCardHint",
            "Its IDs are added to your list. The PIN is used once and not kept.",
          )}
        </Text>
        <PinForm
          label={t("certSign.signer.pin", "PIN")}
          value={pin}
          onChange={(value) => {
            setPin(value);
            setFailed(false);
          }}
          onSubmit={() => void submit()}
          submitting={submitting}
          error={
            failed
              ? t(
                  "certSign.signer.tokenError",
                  "Couldn't unlock your key. Check the PIN and that the key is inserted, then try again.",
                )
              : undefined
          }
          focusRequested
        />
        {optionsOpen ? (
          <NumberInput
            size="xs"
            label={
              <Group gap={4} wrap="nowrap" component="span">
                {t("certSign.signer.slot", "Slot")}
                <InfoTooltip
                  label={t(
                    "certSign.signer.slotHint",
                    "Only needed when more than one key is plugged in.",
                  )}
                />
              </Group>
            }
            placeholder={t("certSign.signer.slotAuto", "Auto")}
            value={slot ?? ""}
            onChange={(v) =>
              onSlotChange(v === "" || v == null ? undefined : Number(v))
            }
            min={0}
            allowDecimal={false}
            data-testid="card-read-slot"
          />
        ) : (
          <button
            type="button"
            className="signer-link"
            onClick={() => setOptionsOpen(true)}
          >
            {t("certSign.signer.moreOptions", "More options")}
          </button>
        )}
      </Stack>
    </Modal>
  );
};

export default CardReadModal;
