import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Stack, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { Checkbox } from "@editor/ui/Checkbox";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Collapsible } from "@editor/ui/Collapsible";
import { IconSignatureTile } from "@editor/components/tools/sign/wallet/SignatureTile";
import {
  SignatureImagePicker,
  signatureImageFile,
  type SignatureImageChoice,
} from "@editor/components/shared/signatureFields/SignatureImagePicker";
import { useSignatureLibrary } from "@editor/components/tools/sign/wallet/useSignatureLibrary";
import { CreateSignatureModal } from "@editor/components/tools/sign/createSignature/CreateSignatureModal";
import { defaultSignatureName } from "@editor/components/tools/sign/createSignature/createTabs";
import type {
  CreatedSignature,
  SaveChoice,
} from "@editor/components/tools/sign/createSignature/types";
import { uniqueName } from "@editor/utils/uniqueName";
import { StampPreviewFrame } from "@editor/components/shared/signatureFields/StampPreviewFrame";

interface SignatureAppearanceSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
  /** The stamp as it will be drawn, shown above the options that change it. */
  preview?: string | null;
  /** Called when the user ticks Show signature on page or opens More options. */
  onStarted?: () => void;
}

type SectionProps = Pick<
  SignatureAppearanceSettingsProps,
  "parameters" | "onParameterChange"
> & { disabled: boolean };

const SignatureAppearanceSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  preview,
  onStarted,
}: SignatureAppearanceSettingsProps) => {
  const { t } = useTranslation();
  const signatureAdded = parameters.stampGraphic !== "NONE";

  return (
    <Stack gap="md">
      <Checkbox
        label={t("certSign.appearance.showOnPage", "Show signature on page")}
        checked={parameters.showSignature}
        onChange={(event) => {
          const shown = event.currentTarget.checked;
          onParameterChange("showSignature", shown);
          if (shown) onStarted?.();
        }}
        disabled={disabled}
      />

      {parameters.showSignature && (
        <>
          {preview && (
            <StampPreviewFrame
              src={preview}
              alt={t(
                "certSign.appearance.placement.stampPreview",
                "How the signature will look",
              )}
            />
          )}
          <Checkbox
            label={t(
              "certSign.appearance.graphic.include",
              "Add your signature",
            )}
            info={t(
              "certSign.appearance.graphic.includeInfo",
              "Shown beside the signing details: your name, or a signature you draw, type or upload.",
            )}
            checked={signatureAdded}
            onChange={(event) =>
              onParameterChange(
                "stampGraphic",
                !event.currentTarget.checked
                  ? "NONE"
                  : parameters.signatureImage
                    ? "IMAGE"
                    : "NAME",
              )
            }
            disabled={disabled}
          />
          {signatureAdded && (
            <SignatureChoice
              parameters={parameters}
              onParameterChange={onParameterChange}
              disabled={disabled}
            />
          )}
        </>
      )}

      <MoreOptions
        parameters={parameters}
        onParameterChange={onParameterChange}
        disabled={disabled}
        onOpen={onStarted}
      />
    </Stack>
  );
};

const SignatureChoice = ({
  parameters,
  onParameterChange,
  disabled,
}: SectionProps) => {
  const { t } = useTranslation();
  const library = useSignatureLibrary();
  const [creating, setCreating] = useState(false);
  const saved = useMemo(
    () =>
      [...library.mine, ...library.shared].map(
        (signature): SignatureImageChoice => ({
          id: signature.id,
          label: signature.label,
          dataUrl: signature.dataUrl,
        }),
      ),
    [library.mine, library.shared],
  );
  const graphic = parameters.stampGraphic;

  const pickImage = (file: File | undefined) => {
    onParameterChange("signatureImage", file);
    onParameterChange("stampGraphic", "IMAGE");
  };

  const add = async (created: CreatedSignature, choice: SaveChoice | null) => {
    const entry = choice ? await library.save(created, choice) : null;
    pickImage(
      await signatureImageFile({
        id: entry?.key,
        label:
          entry?.label ??
          uniqueName(defaultSignatureName(t, created.source), library.labels),
        dataUrl: created.dataUrl,
      }),
    );
    setCreating(false);
  };

  return (
    <>
      <SignatureImagePicker
        headingHidden
        addLabel={t("certSign.appearance.graphic.addNew", "New")}
        saved={saved}
        value={parameters.signatureImage}
        onChange={pickImage}
        onAdd={() => setCreating(true)}
        selectionShown={graphic === "IMAGE"}
        disabled={disabled}
        leadingTiles={
          <IconSignatureTile
            label={t("certSign.appearance.graphic.yourName", "Your name")}
            icon="type"
            selected={graphic === "NAME"}
            disabled={disabled}
            onClick={() => onParameterChange("stampGraphic", "NAME")}
          />
        }
      />
      {creating && (
        <CreateSignatureModal
          initialTab="draw"
          onClose={() => setCreating(false)}
          onCreate={add}
          limits={{
            canSave: !library.isFull,
            maxLimit: library.maxLimit,
            canShare: library.canShare,
            browserStorage: library.browserStorage,
            remainingSlots: library.maxLimit - library.count,
          }}
          showPhoneTab={false}
          existingLabels={library.labels}
        />
      )}
    </>
  );
};

type DetailKey = "reason" | "location" | "name";

const MoreOptions = ({
  parameters,
  onParameterChange,
  disabled,
  onOpen,
}: SectionProps & { onOpen?: () => void }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(
    () => !!(parameters.reason || parameters.location || parameters.name),
  );

  return (
    <Collapsible
      open={open}
      onToggle={() => {
        if (!open) onOpen?.();
        setOpen(!open);
      }}
      header={t("certSign.appearance.moreOptions", "More options")}
    >
      <Stack gap="sm" pt="xs">
        {parameters.showSignature && (
          <>
            <Checkbox
              label={t(
                "certSign.appearance.graphic.watermark",
                "Logo behind signature",
              )}
              info={t(
                "certSign.appearance.graphic.watermarkInfo",
                "Your organisation's logo if an admin has uploaded one, otherwise the Stirling PDF logo, faded behind the signature.",
              )}
              checked={parameters.showWatermark}
              onChange={(event) =>
                onParameterChange("showWatermark", event.currentTarget.checked)
              }
              disabled={disabled}
            />
            <Checkbox
              label={t(
                "certSign.appearance.graphic.certificateDetails",
                "Certificate details",
              )}
              info={t(
                "certSign.appearance.graphic.certificateDetailsInfo",
                "Adds a line with the certificate's full name, such as CN=Ada Lovelace, O=Example Ltd.",
              )}
              checked={parameters.showCertificateDetails}
              onChange={(event) =>
                onParameterChange(
                  "showCertificateDetails",
                  event.currentTarget.checked,
                )
              }
              disabled={disabled}
            />
          </>
        )}
        <SignatureDetails
          parameters={parameters}
          onParameterChange={onParameterChange}
          disabled={disabled}
        />
      </Stack>
    </Collapsible>
  );
};

const SignatureDetails = ({
  parameters,
  onParameterChange,
  disabled,
}: SectionProps) => {
  const { t } = useTranslation();
  const [opened, setOpened] = useState<DetailKey[]>([]);
  const [justOpened, setJustOpened] = useState<DetailKey | null>(null);
  const inputs = useRef(new Map<DetailKey, HTMLInputElement>());
  useEffect(() => {
    if (!justOpened) return;
    const input = inputs.current.get(justOpened);
    input?.scrollIntoView({ block: "center", behavior: "smooth" });
    input?.focus({ preventScroll: true });
    setJustOpened(null);
  }, [justOpened]);
  const details: {
    key: DetailKey;
    label: string;
    info: string;
    placeholder?: string;
  }[] = [
    {
      key: "reason",
      label: t("certSign.reason", "Reason"),
      info: t(
        "certSign.reasonInfo",
        'Why you are signing, such as "Approval". Stored in the signature\'s details.',
      ),
    },
    {
      key: "location",
      label: t("certSign.location", "Location"),
      info: t(
        "certSign.locationInfo",
        'Where you signed, such as "London Office". Stored in the signature\'s details; it does not move the signature on the page.',
      ),
    },
    {
      key: "name",
      label: t("certSign.appearance.options.signerName", "Signer name"),
      info: t(
        "certSign.appearance.options.signerNameInfo",
        'Shown as the large name on the signature. "Digitally signed by" always names the certificate\'s holder.',
      ),
      placeholder: t(
        "certSign.appearance.options.signerNamePlaceholder",
        "Uses the name on the certificate",
      ),
    },
  ];
  const shown = details.filter(
    (detail) => parameters[detail.key] || opened.includes(detail.key),
  );
  const hidden = details.filter((detail) => !shown.includes(detail));
  const close = (key: DetailKey) => {
    setOpened((keys) => keys.filter((open) => open !== key));
    onParameterChange(key, "");
  };

  return (
    <Stack gap="xs">
      {shown.map((detail) => (
        <TextInput
          key={detail.key}
          {...infoLabelProps(detail.label, detail.info)}
          placeholder={detail.placeholder}
          value={parameters[detail.key]}
          className={privateContentClassName}
          ref={(input) => {
            if (input) inputs.current.set(detail.key, input);
            else inputs.current.delete(detail.key);
          }}
          onChange={(event) =>
            onParameterChange(detail.key, event.currentTarget.value)
          }
          disabled={disabled}
          rightSection={
            <ActionIcon
              variant="tertiary"
              accent="neutral"
              size="sm"
              onClick={() => close(detail.key)}
              disabled={disabled}
              aria-label={t(
                "certSign.appearance.details.remove",
                "Remove {{detail}}",
                { detail: detail.label },
              )}
            >
              <Icon name="x" size={14} />
            </ActionIcon>
          }
        />
      ))}
      {hidden.length > 0 && (
        <Group gap="xs">
          {hidden.map((detail) => (
            <Button
              key={detail.key}
              variant="tertiary"
              size="sm"
              leftSection={<Icon name="plus" size={14} />}
              onClick={() => {
                setOpened((keys) => [...keys, detail.key]);
                setJustOpened(detail.key);
              }}
              disabled={disabled}
            >
              {detail.label}
            </Button>
          ))}
        </Group>
      )}
    </Stack>
  );
};

export default SignatureAppearanceSettings;
