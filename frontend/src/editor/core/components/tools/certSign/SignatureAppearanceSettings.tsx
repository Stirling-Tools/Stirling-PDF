import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Group, Stack, Text, TextInput, NumberInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { CertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Collapsible } from "@editor/ui/Collapsible";
import { SettingsToggleRow } from "@editor/components/shared/config/SettingsToggleRow";
import { IconSignatureTile } from "@editor/components/tools/sign/wallet/SignatureTile";
import {
  SignatureImagePicker,
  signatureImageFile,
} from "@editor/components/shared/signatureFields/SignatureImagePicker";
import { useSignatureLibrary } from "@editor/components/tools/sign/wallet/useSignatureLibrary";
import { CreateSignatureModal } from "@editor/components/tools/sign/createSignature/CreateSignatureModal";
import { defaultSignatureName } from "@editor/components/tools/sign/createSignature/createTabs";
import type {
  CreatedSignature,
  SaveChoice,
} from "@editor/components/tools/sign/createSignature/types";
import { uniqueName } from "@editor/utils/uniqueName";
import { SignatureFieldList } from "@editor/components/shared/signatureFields/SignatureFieldList";
import { StampPreviewFrame } from "@editor/components/shared/signatureFields/StampPreviewFrame";

interface SignatureAppearanceSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
  /** Field choice and on-page placement; absent where no single document is open. */
  placement?: CertSignStampPlacement;
  /** The stamp as it will be drawn, shown above the options that change it. */
  preview?: string | null;
}

const SignatureAppearanceSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  placement,
  preview,
}: SignatureAppearanceSettingsProps) => {
  const { t } = useTranslation();

  return (
    <Stack gap="md">
      <SettingsToggleRow
        label={t("certSign.appearance.showOnPage", "Show signature on page")}
        checked={parameters.showSignature}
        onChange={(checked) => onParameterChange("showSignature", checked)}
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
          <WhereToSign
            placement={placement}
            parameters={parameters}
            onParameterChange={onParameterChange}
            disabled={disabled}
          />
          <GraphicChoice
            parameters={parameters}
            onParameterChange={onParameterChange}
            disabled={disabled}
          />
        </>
      )}

      <MoreOptions
        parameters={parameters}
        onParameterChange={onParameterChange}
        disabled={disabled}
      />
    </Stack>
  );
};

type SectionProps = Pick<
  SignatureAppearanceSettingsProps,
  "parameters" | "onParameterChange"
> & { disabled: boolean };

type DetailKey = "reason" | "location" | "name";

const MoreOptions = ({
  parameters,
  onParameterChange,
  disabled,
}: SectionProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(
    () => !!(parameters.reason || parameters.location || parameters.name),
  );

  return (
    <Collapsible
      open={open}
      onToggle={() => setOpen((wasOpen) => !wasOpen)}
      header={t("certSign.appearance.moreOptions", "More options")}
    >
      <Stack gap="sm" pt="xs">
        {parameters.showSignature && (
          <>
            <SettingsToggleRow
              label={t(
                "certSign.appearance.graphic.watermark",
                "Logo behind signature",
              )}
              checked={parameters.showWatermark}
              onChange={(checked) =>
                onParameterChange("showWatermark", checked)
              }
              disabled={disabled}
            />
            <SettingsToggleRow
              label={t(
                "certSign.appearance.graphic.certificateDetails",
                "Certificate details",
              )}
              checked={parameters.showCertificateDetails}
              onChange={(checked) =>
                onParameterChange("showCertificateDetails", checked)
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

const GraphicChoice = ({
  parameters,
  onParameterChange,
  disabled,
}: SectionProps) => {
  const { t } = useTranslation();
  const library = useSignatureLibrary();
  const [adding, setAdding] = useState(false);
  const saved = useMemo(
    () =>
      [...library.mine, ...library.shared].map((signature) => ({
        id: signature.id,
        label: signature.label,
        dataUrl: signature.dataUrl,
      })),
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
    setAdding(false);
  };

  return (
    <>
      <SignatureImagePicker
        title={t("certSign.appearance.graphic.chooseTitle", "Signature")}
        hint={t(
          "certSign.appearance.graphic.chooseHint",
          "Drawn beside the signing details: your handwritten signature or seal, your name, or nothing.",
        )}
        addLabel={t("certSign.appearance.graphic.addHandwritten", "Draw")}
        saved={saved}
        value={parameters.signatureImage}
        onChange={pickImage}
        onAdd={() => setAdding(true)}
        selectionShown={graphic === "IMAGE"}
        disabled={disabled}
        extraTiles={
          <>
            <IconSignatureTile
              label={t("certSign.appearance.graphic.name", "Name")}
              icon="type"
              selected={graphic === "NAME"}
              disabled={disabled}
              onClick={() => onParameterChange("stampGraphic", "NAME")}
            />
            <IconSignatureTile
              label={t("certSign.appearance.graphic.none", "None")}
              icon="square-dashed"
              selected={graphic === "NONE"}
              disabled={disabled}
              onClick={() => onParameterChange("stampGraphic", "NONE")}
            />
          </>
        }
      />
      {adding && (
        <CreateSignatureModal
          initialTab="draw"
          onClose={() => setAdding(false)}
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

type Position = "field" | "custom";

const WhereToSign = ({
  placement,
  parameters,
  onParameterChange,
  disabled,
}: SectionProps & { placement?: CertSignStampPlacement }) => {
  const { t } = useTranslation();
  const titleId = useId();
  const title = t("certSign.appearance.placement.where", "Where to sign");
  const fields = placement?.layout?.emptyFields ?? [];
  const [lastField, setLastField] = useState<string | null>(null);
  const position: Position =
    fields.length > 0 && parameters.fieldName ? "field" : "custom";

  const choosePosition = (next: Position) => {
    if (next === "custom") {
      setLastField(parameters.fieldName ?? null);
      onParameterChange("fieldName", undefined);
      return;
    }
    const remembered = fields.find((field) => field.name === lastField);
    onParameterChange("fieldName", (remembered ?? fields[0]).name);
  };

  return (
    <Stack gap="xs">
      <Text id={titleId} size="sm" fw={500}>
        {title}
      </Text>
      {fields.length > 0 && (
        <SegmentedControl<Position>
          fullWidth
          size="sm"
          value={position}
          onChange={choosePosition}
          disabled={disabled}
          ariaLabelledBy={titleId}
          options={[
            {
              value: "field",
              label: t(
                "certSign.appearance.placement.signatureField",
                "Signature field",
              ),
            },
            {
              value: "custom",
              label: t("signatureFields.customPosition", "Custom position"),
            },
          ]}
        />
      )}
      {position === "field" ? (
        <SignatureFieldList
          title={title}
          titleHidden
          fields={fields}
          selected={parameters.fieldName ?? null}
          onChange={(fieldName) =>
            onParameterChange("fieldName", fieldName ?? undefined)
          }
          disabled={disabled}
        />
      ) : placement ? (
        <PlaceOnPage
          placement={placement}
          parameters={parameters}
          onParameterChange={onParameterChange}
          disabled={disabled}
        />
      ) : (
        <CornerPage
          parameters={parameters}
          onParameterChange={onParameterChange}
          disabled={disabled}
        />
      )}
    </Stack>
  );
};

const PlaceOnPage = ({
  placement,
  parameters,
  onParameterChange,
  disabled,
}: SectionProps & { placement: CertSignStampPlacement }) => {
  const { t } = useTranslation();
  const icon = <Icon name="locate-fixed" size={16} />;

  if (placement.placing) {
    return (
      <Banner
        tone="info"
        icon={icon}
        description={t(
          "certSign.appearance.placement.clickPage",
          "Click the page where the signature should go.",
        )}
        action={
          <Button variant="tertiary" size="sm" onClick={placement.remove}>
            {t("certSign.appearance.placement.cancel", "Cancel")}
          </Button>
        }
      />
    );
  }

  if (placement.placedPage !== null) {
    return (
      <Stack gap={6}>
        <Banner
          tone="neutral"
          icon={icon}
          title={t(
            "certSign.appearance.placement.placedOnPage",
            "Placed on page {{page}}",
            { page: placement.placedPage },
          )}
          description={t(
            "certSign.appearance.placement.adjust",
            "Drag the box to move it, or drag a corner to resize it.",
          )}
        />
        <Group gap="xs">
          <Button
            variant="tertiary"
            size="sm"
            onClick={placement.place}
            disabled={disabled}
          >
            {t("certSign.appearance.placement.placeAgain", "Place again")}
          </Button>
          <Button
            variant="tertiary"
            size="sm"
            onClick={placement.remove}
            disabled={disabled}
          >
            {t("certSign.appearance.placement.useCorner", "Use default corner")}
          </Button>
        </Group>
      </Stack>
    );
  }

  return (
    <Stack gap={6}>
      <Button
        variant="secondary"
        leftSection={icon}
        onClick={placement.place}
        disabled={disabled}
      >
        {t("certSign.appearance.placement.place", "Place on the page")}
      </Button>
      <CornerPage
        parameters={parameters}
        onParameterChange={onParameterChange}
        disabled={disabled}
      />
    </Stack>
  );
};

const CornerPage = ({
  parameters,
  onParameterChange,
  disabled,
}: SectionProps) => {
  const { t } = useTranslation();
  const label = t(
    "certSign.appearance.placement.cornerPage",
    "Or the bottom-right corner of page",
  );
  return (
    <Group gap="xs" wrap="nowrap" justify="space-between">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <NumberInput
        aria-label={label}
        size="xs"
        w={72}
        value={parameters.pageNumber}
        onChange={(value) =>
          onParameterChange("pageNumber", typeof value === "number" ? value : 1)
        }
        min={1}
        disabled={disabled}
      />
    </Group>
  );
};

export default SignatureAppearanceSettings;
