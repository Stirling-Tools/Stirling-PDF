import { useEffect, useMemo, useRef, useState } from "react";
import { Stack, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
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
  signaturePicked = true,
  onSignaturePicked,
}: SignatureAppearanceSettingsProps) => {
  const { t } = useTranslation();
  const signatureAdded = parameters.stampGraphic !== "NONE";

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
          {preview && (
            <StampPreviewFrame
              src={preview}
              alt={t(
                "certSign.appearance.placement.stampPreview",
                "How the signature will look",
              )}
            />
          )}
          <ToolCheckbox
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
              picked={signaturePicked}
              onPicked={onSignaturePicked}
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
  picked,
  onPicked,
}: SectionProps & { picked: boolean; onPicked?: () => void }) => {
  const { t } = useTranslation();
  const library = useSignatureLibrary();
  const [creating, setCreating] = useState(false);
  // The signature last used when the tool opened leads and is tagged, but is
  // never picked for the user (see CertSign). It is held for the visit, so
  // picking another does not move tiles under the pointer.
  const [lastUsedOnOpen, setLastUsedOnOpen] = useState<string | null>(null);
  if (lastUsedOnOpen === null && library.lastUsedId) {
    setLastUsedOnOpen(library.lastUsedId);
  }
  const saved = useMemo(() => {
    const all = [...library.mine, ...library.shared];
    const lastUsed = all.find((signature) => signature.id === lastUsedOnOpen);
    return [
      ...(lastUsed ? [lastUsed] : []),
      ...all.filter((signature) => signature !== lastUsed),
    ].map((signature): SignatureImageChoice => ({
      id: signature.id,
      label: signature.label,
      dataUrl: signature.dataUrl,
      badge:
        signature === lastUsed
          ? t("sign.wallet.lastUsed", "Last used")
          : undefined,
    }));
  }, [library.mine, library.shared, lastUsedOnOpen, t]);
  const graphic = picked ? parameters.stampGraphic : null;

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
    onParameterChange("stampGraphic", "NAME");
    onPicked?.();
  };

  const pickImage = (file: File | undefined) => {
    onParameterChange("signatureImage", file);
    onParameterChange("stampGraphic", "IMAGE");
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
    if (stillCurrent()) {
      pickImage(file);
      if (entry) library.markUsed(entry.key);
    }
    setCreating(false);
  };

  return (
    <>
      <SignatureImagePicker
        headingHidden
        addLabel={t("sign.wallet.new", "New signature")}
        saved={saved}
        value={parameters.signatureImage}
        onChange={pickImage}
        onPickStart={startImage}
        onPickedSaved={library.markUsed}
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
            <ToolCheckbox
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
            <ToolCheckbox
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
  const details: { key: DetailKey; label: string; info: string }[] = [
    {
      key: "reason",
      label: t("certSign.reason", "Reason"),
      info: parameters.showSignature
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
      info: parameters.showSignature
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
      info: signerNameInfo(t, parameters),
    },
  ];

  return (
    <Stack gap="xs">
      {details.map((detail) => (
        <TextInput
          key={detail.key}
          {...infoLabelProps(detail.label, detail.info)}
          value={parameters[detail.key]}
          className={privateContentClassName}
          onChange={(event) =>
            onParameterChange(detail.key, event.currentTarget.value)
          }
          disabled={disabled}
        />
      ))}
    </Stack>
  );
};

/**
 * The name is always saved in the signature's Name entry, but only the "Your
 * name" graphic prints it, and readers name the signer from the certificate
 * when it has a name (ISO 32000-1, 12.8.1).
 */
function signerNameInfo(t: TFunction, parameters: CertSignParameters): string {
  if (!parameters.showSignature) {
    return t(
      "certSign.appearance.details.nameSaved",
      "Saved in the signature's Name entry. PDF readers normally show the certificate's name as the signer.",
    );
  }
  switch (parameters.stampGraphic) {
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
    case "NONE":
      return t(
        "certSign.appearance.details.nameWithoutSignature",
        "Saved in the signature's Name entry. Not printed on the page while Add your signature is off. PDF readers normally show the certificate's name as the signer.",
      );
  }
}

export default SignatureAppearanceSettings;
