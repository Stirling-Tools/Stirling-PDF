import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Stack, Text, TextInput, NumberInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type {
  CertSignParameters,
  StampGraphic,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { CertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { ToggleSwitch } from "@editor/ui/ToggleSwitch";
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

/** The stamp settings the tool, a signing request and its participants share. */
export type StampValues = Pick<
  CertSignParameters,
  | "showSignature"
  | "reason"
  | "location"
  | "name"
  | "pageNumber"
  | "stampGraphic"
  | "signatureImage"
  | "showWatermark"
  | "showCertificateDetails"
  | "fieldName"
>;

type StampChange<K extends keyof StampValues> = <P extends K>(
  key: P,
  value: CertSignParameters[P],
) => void;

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

  const details = (
    <SignatureDetails
      values={parameters}
      onChange={onParameterChange}
      disabled={disabled}
    />
  );

  return (
    <Stack gap="md">
      <ToggleSwitch
        checked={parameters.showSignature}
        onChange={(checked) => onParameterChange("showSignature", checked)}
        label={t("certSign.appearance.showOnPage", "Show signature on page")}
        disabled={disabled}
      />

      {parameters.showSignature ? (
        <Stack gap="sm">
          <StampPreview preview={preview} />
          <GraphicChoice
            values={parameters}
            onChange={onParameterChange}
            disabled={disabled}
          />
          <StampOptions
            values={parameters}
            onChange={onParameterChange}
            disabled={disabled}
          />
          {details}
          <StampPlacementChoice
            placement={placement}
            values={parameters}
            onChange={onParameterChange}
            disabled={disabled}
          />
        </Stack>
      ) : (
        details
      )}
    </Stack>
  );
};

interface SectionProps<K extends keyof StampValues> {
  values: Pick<CertSignParameters, K>;
  onChange: StampChange<K>;
  disabled?: boolean;
}

export const StampPreview = ({ preview }: { preview?: string | null }) => {
  const { t } = useTranslation();
  if (!preview) return null;
  return (
    <StampPreviewFrame
      src={preview}
      alt={t(
        "certSign.appearance.placement.stampPreview",
        "How the signature will look",
      )}
    />
  );
};

/** The logo and certificate-details switches. */
export const StampOptions = ({
  values,
  onChange,
  disabled = false,
}: SectionProps<"showWatermark" | "showCertificateDetails">) => {
  const { t } = useTranslation();
  return (
    <>
      <ToggleSwitch
        checked={values.showWatermark}
        onChange={(checked) => onChange("showWatermark", checked)}
        label={t(
          "certSign.appearance.graphic.watermark",
          "Logo behind signature",
        )}
        disabled={disabled}
      />
      <ToggleSwitch
        checked={values.showCertificateDetails}
        onChange={(checked) => onChange("showCertificateDetails", checked)}
        label={t(
          "certSign.appearance.graphic.certificateDetails",
          "Certificate details",
        )}
        disabled={disabled}
      />
    </>
  );
};

type DetailKey = "reason" | "location" | "name";

export const SignatureDetails = ({
  values,
  onChange,
  disabled = false,
  keys = ["reason", "location", "name"],
}: {
  values: Partial<Pick<StampValues, DetailKey>>;
  onChange: (key: DetailKey, value: string) => void;
  disabled?: boolean;
  keys?: DetailKey[];
}) => {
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
  const offered = details.filter((detail) => keys.includes(detail.key));
  const shown = offered.filter(
    (detail) => values[detail.key] || opened.includes(detail.key),
  );
  const hidden = offered.filter((detail) => !shown.includes(detail));
  const close = (key: DetailKey) => {
    setOpened((open) => open.filter((entry) => entry !== key));
    onChange(key, "");
  };

  return (
    <Stack gap="xs">
      {shown.map((detail) => (
        <TextInput
          key={detail.key}
          {...infoLabelProps(detail.label, detail.info)}
          placeholder={detail.placeholder}
          value={values[detail.key] ?? ""}
          className={privateContentClassName}
          ref={(input) => {
            if (input) inputs.current.set(detail.key, input);
            else inputs.current.delete(detail.key);
          }}
          onChange={(event) => onChange(detail.key, event.currentTarget.value)}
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
                setOpened((open) => [...open, detail.key]);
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

export const GraphicChoice = ({
  values,
  onChange,
  disabled = false,
}: SectionProps<"stampGraphic" | "signatureImage">) => {
  const { t } = useTranslation();

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        {t("certSign.appearance.graphic.title", "Beside the details")}
      </Text>
      <SegmentedControl<StampGraphic>
        fullWidth
        value={values.stampGraphic}
        onChange={(next) => onChange("stampGraphic", next)}
        disabled={disabled}
        ariaLabel={t("certSign.appearance.graphic.title", "Beside the details")}
        options={[
          {
            value: "NAME",
            label: t("certSign.appearance.graphic.name", "Name"),
          },
          {
            value: "IMAGE",
            label: t("certSign.appearance.graphic.image", "Image"),
          },
          {
            value: "NONE",
            label: t("certSign.appearance.graphic.none", "None"),
          },
        ]}
      />
      {values.stampGraphic === "IMAGE" && (
        <SavedOrNewImage
          value={values.signatureImage}
          onChange={(file) => onChange("signatureImage", file)}
          disabled={disabled}
        />
      )}
    </Stack>
  );
};

const SavedOrNewImage = ({
  value,
  onChange,
  disabled,
}: {
  value: File | undefined;
  onChange: (file: File | undefined) => void;
  disabled: boolean;
}) => {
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

  const add = async (created: CreatedSignature, choice: SaveChoice | null) => {
    const entry = choice ? await library.save(created, choice) : null;
    onChange(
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
        saved={saved}
        value={value}
        onChange={onChange}
        onAdd={() => setAdding(true)}
        disabled={disabled}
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

/** An empty field to sign into, or a box on the page; just a page number without a document. */
export const StampPlacementChoice = ({
  placement,
  values,
  onChange,
  disabled = false,
}: SectionProps<"fieldName" | "pageNumber"> & {
  placement?: CertSignStampPlacement;
}) => {
  if (!placement) {
    return (
      <PageNumberInput
        values={values}
        onChange={onChange}
        disabled={disabled}
      />
    );
  }
  return (
    <>
      <FieldChoice
        placement={placement}
        values={values}
        onChange={onChange}
        disabled={disabled}
      />
      {!values.fieldName && (
        <PlaceOnPage
          placement={placement}
          values={values}
          onChange={onChange}
          disabled={disabled}
        />
      )}
    </>
  );
};

const FieldChoice = ({
  placement,
  values,
  onChange,
  disabled,
}: SectionProps<"fieldName"> & { placement: CertSignStampPlacement }) => {
  const { t } = useTranslation();
  const fields = placement.fields;
  if (fields.length === 0) return null;

  return (
    <SignatureFieldList
      title={t("certSign.appearance.placement.where", "Where to sign")}
      fields={fields}
      selected={values.fieldName ?? null}
      onChange={(fieldName) => onChange("fieldName", fieldName ?? undefined)}
      allowCustomPosition
      disabled={disabled}
    />
  );
};

const PlaceOnPage = ({
  placement,
  values,
  onChange,
  disabled,
}: SectionProps<"pageNumber"> & { placement: CertSignStampPlacement }) => {
  const { t } = useTranslation();
  const icon = <Icon name="locate-fixed" size={16} />;

  if (placement.placing) {
    return (
      <Stack gap="xs">
        <Banner
          tone="info"
          icon={icon}
          description={t(
            "certSign.appearance.placement.clickPage",
            "Click the page where the signature should go.",
          )}
        />
        <Group gap="xs">
          <Button variant="secondary" size="sm" onClick={placement.remove}>
            {t("certSign.appearance.placement.cancel", "Cancel")}
          </Button>
        </Group>
      </Stack>
    );
  }

  if (placement.placedPage !== null) {
    return (
      <Stack gap="xs">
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
            variant="secondary"
            size="sm"
            onClick={placement.place}
            disabled={disabled}
          >
            {t("certSign.appearance.placement.placeAgain", "Place again")}
          </Button>
          <Button
            variant="secondary"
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
    <Stack gap="xs">
      <Button
        variant="secondary"
        leftSection={icon}
        onClick={placement.place}
        disabled={disabled}
      >
        {t("certSign.appearance.placement.place", "Place on the page")}
      </Button>
      <PageNumberInput
        values={values}
        onChange={onChange}
        disabled={disabled}
        label={t(
          "certSign.appearance.placement.cornerPage",
          "Or the bottom-right corner of page",
        )}
      />
    </Stack>
  );
};

export const PageNumberInput = ({
  values,
  onChange,
  disabled,
  label,
}: SectionProps<"pageNumber"> & { label?: string }) => {
  const { t } = useTranslation();
  return (
    <NumberInput
      label={label ?? t("certSign.pageNumber", "Page Number")}
      value={values.pageNumber}
      onChange={(value) =>
        onChange("pageNumber", typeof value === "number" ? value : 1)
      }
      min={1}
      disabled={disabled}
    />
  );
};

export default SignatureAppearanceSettings;
