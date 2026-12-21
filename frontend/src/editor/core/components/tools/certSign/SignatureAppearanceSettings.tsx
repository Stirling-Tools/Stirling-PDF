import { useEffect, useMemo, useRef, useState } from "react";
import { NumberInput, Stack, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type {
  CertSignParameters,
  StampGraphic,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { ToolCheckbox } from "@editor/components/tools/shared/ToolCheckbox";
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
  /** The stamp as it will be drawn, shown above the options that change it. */
  preview?: string | null;
  /** Called when the user ticks Show signature on page or opens More options. */
  onStarted?: () => void;
  /**
   * False until the user picks a tile, so none shows as chosen whatever the graphic.
   * Absent, the current graphic counts as picked.
   */
  signaturePicked?: boolean;
  /** Called on each pick of a tile, once its graphic is set. */
  onSignaturePicked?: () => void;
}

interface SectionProps<K extends keyof StampValues> {
  values: Pick<CertSignParameters, K>;
  onChange: StampChange<K>;
  disabled?: boolean;
}

const SignatureAppearanceSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  preview,
  onStarted,
  signaturePicked = true,
  onSignaturePicked,
}: SignatureAppearanceSettingsProps) => {
  const { t } = useTranslation();

  return (
    <Stack gap="md">
      <ToolCheckbox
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
          <StampPreview preview={preview} />
          <GraphicChoice
            values={parameters}
            onChange={onParameterChange}
            disabled={disabled}
            picked={signaturePicked}
            onPicked={onSignaturePicked}
          />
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

interface StampPreviewProps {
  preview?: string | null;
}

export function StampPreview({ preview }: StampPreviewProps) {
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
}

type GraphicProps = SectionProps<"stampGraphic" | "signatureImage"> & {
  /** False until the user picks a tile; absent, the current graphic counts as picked. */
  picked?: boolean;
  onPicked?: () => void;
};

/** The Add your signature switch and, while it is on, the tile to sign with. */
export function GraphicChoice({
  values,
  onChange,
  disabled = false,
  picked = true,
  onPicked,
}: GraphicProps) {
  const { t } = useTranslation();
  const signatureAdded = values.stampGraphic !== "NONE";
  const graphicWhenAdded: StampGraphic = values.signatureImage
    ? "IMAGE"
    : "NAME";

  return (
    <>
      <ToolCheckbox
        label={t("certSign.appearance.graphic.include", "Add your signature")}
        info={t(
          "certSign.appearance.graphic.includeInfo",
          "Shown beside the signing details: your name, or a signature you draw, type or upload.",
        )}
        checked={signatureAdded}
        onChange={(event) =>
          onChange(
            "stampGraphic",
            event.currentTarget.checked ? graphicWhenAdded : "NONE",
          )
        }
        disabled={disabled}
      />
      {signatureAdded && (
        <SignatureChoice
          values={values}
          onChange={onChange}
          disabled={disabled}
          picked={picked}
          onPicked={onPicked}
        />
      )}
    </>
  );
}

const SignatureChoice = ({
  values,
  onChange,
  disabled = false,
  picked = true,
  onPicked,
}: GraphicProps) => {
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
  const graphic = picked ? values.stampGraphic : null;

  // An image arrives after it decodes, so each pick holds a token: any later
  // choice, including another image, makes an earlier pick's result stale.
  const latestChoice = useRef(0);
  useEffect(
    () => () => {
      latestChoice.current += 1;
    },
    [],
  );
  const startImage = () => {
    const token = ++latestChoice.current;
    return () => token === latestChoice.current;
  };
  const chooseName = () => {
    latestChoice.current += 1;
    onChange("stampGraphic", "NAME");
    onPicked?.();
  };

  const pickImage = (file: File | undefined) => {
    onChange("signatureImage", file);
    onChange("stampGraphic", "IMAGE");
    onPicked?.();
  };

  const add = async (created: CreatedSignature, choice: SaveChoice | null) => {
    const stillCurrent = startImage();
    const entry = choice ? await library.save(created, choice) : null;
    const file = await signatureImageFile({
      id: entry?.key,
      label:
        entry?.label ??
        uniqueName(defaultSignatureName(t, created.source), library.labels),
      dataUrl: created.dataUrl,
    });
    if (stillCurrent()) pickImage(file);
    setCreating(false);
  };

  return (
    <>
      <SignatureImagePicker
        headingHidden
        addLabel={t("sign.wallet.new", "New signature")}
        saved={saved}
        value={values.signatureImage}
        onChange={pickImage}
        onPickStart={startImage}
        onAdd={() => setCreating(true)}
        selectionShown={graphic === "IMAGE"}
        disabled={disabled}
        leadingTiles={
          <IconSignatureTile
            label={t("certSign.appearance.graphic.yourName", "Your name")}
            icon="type"
            selected={graphic === "NAME"}
            disabled={disabled}
            onClick={chooseName}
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
}: Pick<
  SignatureAppearanceSettingsProps,
  "parameters" | "onParameterChange"
> & { disabled: boolean; onOpen?: () => void }) => {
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
          <StampOptions
            values={parameters}
            onChange={onParameterChange}
            disabled={disabled}
          />
        )}
        <SignatureDetails
          values={parameters}
          onChange={onParameterChange}
          disabled={disabled}
        />
      </Stack>
    </Collapsible>
  );
};

/** The logo and certificate-details switches. */
export function StampOptions({
  values,
  onChange,
  disabled = false,
}: SectionProps<"showWatermark" | "showCertificateDetails">) {
  const { t } = useTranslation();
  return (
    <>
      <ToolCheckbox
        label={t(
          "certSign.appearance.graphic.watermark",
          "Logo behind signature",
        )}
        info={t(
          "certSign.appearance.graphic.watermarkInfo",
          "Your organisation's logo if an admin has uploaded one, otherwise the Stirling PDF logo, faded behind the signature.",
        )}
        checked={values.showWatermark}
        onChange={(event) =>
          onChange("showWatermark", event.currentTarget.checked)
        }
        disabled={disabled}
      />
      <ToolCheckbox
        label={t(
          "certSign.appearance.graphic.certificateDetails",
          "Certificate details",
        )}
        info={t(
          "certSign.appearance.graphic.certificateDetailsInfo",
          "Adds a line with the certificate's full name, such as CN=Ada Lovelace, O=Example Ltd.",
        )}
        checked={values.showCertificateDetails}
        onChange={(event) =>
          onChange("showCertificateDetails", event.currentTarget.checked)
        }
        disabled={disabled}
      />
    </>
  );
}

type DetailValues = Partial<
  Pick<StampValues, DetailKey | "showSignature" | "stampGraphic">
>;

interface SignatureDetailsProps {
  values: DetailValues;
  onChange: (key: DetailKey, value: string) => void;
  disabled?: boolean;
  keys?: DetailKey[];
}

export function SignatureDetails({
  values,
  onChange,
  disabled = false,
  keys = ["reason", "location", "name"],
}: SignatureDetailsProps) {
  const { t } = useTranslation();
  const details: { key: DetailKey; label: string; info: string }[] = [
    {
      key: "reason",
      label: t("certSign.reason", "Reason"),
      info: values.showSignature
        ? t(
            "certSign.appearance.details.reasonShown",
            'Why you are signing, such as "Approval". Printed in the signature\'s details on the page and saved in its properties.',
          )
        : t(
            "certSign.appearance.details.reasonSaved",
            'Why you are signing, such as "Approval". Saved in the signature\'s properties.',
          ),
    },
    {
      key: "location",
      label: t("certSign.location", "Location"),
      info: values.showSignature
        ? t(
            "certSign.appearance.details.locationShown",
            'Where you signed, such as "London Office". Printed in the signature\'s details on the page and saved in its properties. It does not move the signature.',
          )
        : t(
            "certSign.appearance.details.locationSaved",
            'Where you signed, such as "London Office". Saved in the signature\'s properties.',
          ),
    },
    {
      key: "name",
      label: t("certSign.appearance.options.signerName", "Signer name"),
      info: signerNameInfo(t, values),
    },
  ];
  const offered = details.filter((detail) => keys.includes(detail.key));

  return (
    <Stack gap="xs">
      {offered.map((detail) => (
        <TextInput
          key={detail.key}
          {...infoLabelProps(detail.label, detail.info)}
          value={values[detail.key] ?? ""}
          className={privateContentClassName}
          onChange={(event) => onChange(detail.key, event.currentTarget.value)}
          disabled={disabled}
        />
      ))}
    </Stack>
  );
}

/**
 * The name is always saved in the signature's Name entry, but only the "Your
 * name" graphic prints it, and readers name the signer from the certificate
 * when it has a name (ISO 32000-1, 12.8.1).
 */
function signerNameInfo(t: TFunction, values: DetailValues): string {
  if (!values.showSignature) {
    return t(
      "certSign.appearance.details.nameSaved",
      "Saved in the signature's Name entry. PDF readers normally show the certificate's name as the signer.",
    );
  }
  switch (values.stampGraphic) {
    case "NAME":
      return t(
        "certSign.appearance.details.nameShown",
        'Printed as the large name on the signature and saved in its Name entry. Leave empty to print the name on the certificate. "Digitally signed by" always names the certificate\'s holder, and PDF readers normally show that name as the signer.',
      );
    case "IMAGE":
      return t(
        "certSign.appearance.details.nameWithImage",
        "Saved in the signature's Name entry. Not printed on the page, which shows your signature instead. PDF readers normally show the certificate's name as the signer.",
      );
    default:
      return t(
        "certSign.appearance.details.nameWithoutSignature",
        "Saved in the signature's Name entry. Not printed on the page while Add your signature is off. PDF readers normally show the certificate's name as the signer.",
      );
  }
}

interface PageNumberInputProps extends SectionProps<"pageNumber"> {
  label?: string;
}

export function PageNumberInput({
  values,
  onChange,
  disabled,
  label,
}: PageNumberInputProps) {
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
}

export default SignatureAppearanceSettings;
