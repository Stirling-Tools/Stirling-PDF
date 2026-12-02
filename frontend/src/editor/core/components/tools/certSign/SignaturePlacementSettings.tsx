import { useState } from "react";
import { Stack, NumberInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { CertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { SignatureFieldList } from "@editor/components/shared/signatureFields/SignatureFieldList";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";

interface SignaturePlacementSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
  /** Field choice and on-page placement; absent where no single document is open. */
  placement?: CertSignStampPlacement;
}

type SectionProps = Omit<
  SignaturePlacementSettingsProps,
  "disabled" | "placement"
> & { disabled: boolean };

type Position = "field" | "custom";

const SignaturePlacementSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  placement,
}: SignaturePlacementSettingsProps) => {
  const { t } = useTranslation();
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
      {fields.length > 0 && (
        <SegmentedControl<Position>
          fullWidth
          size="sm"
          value={position}
          onChange={choosePosition}
          disabled={disabled}
          ariaLabel={t("certSign.appearance.placement.where", "Where to sign")}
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
          title={t(
            "certSign.appearance.placement.fieldsTitle",
            "Empty signature fields",
          )}
          titleHidden
          fields={fields}
          selected={parameters.fieldName ?? null}
          onChange={(fieldName) =>
            onParameterChange("fieldName", fieldName ?? undefined)
          }
          disabled={disabled}
        />
      ) : parameters.fieldName ? (
        <ChosenField
          fieldName={parameters.fieldName}
          onUseCustom={() => onParameterChange("fieldName", undefined)}
          disabled={disabled}
        />
      ) : placement ? (
        <PlaceOnPage
          placement={placement}
          page={parameters.pageNumber}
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
  page,
  disabled,
}: {
  placement: CertSignStampPlacement;
  page: number;
  disabled: boolean;
}) => {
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
          <Button variant="secondary" size="sm" onClick={placement.stopPlacing}>
            {t("certSign.appearance.placement.stop", "Stop")}
          </Button>
        }
      />
    );
  }

  const placed = placement.placedPage !== null;
  return (
    <Stack gap="sm">
      {placed && (
        <Banner
          tone="neutral"
          icon={icon}
          description={t(
            "certSign.appearance.placement.adjust",
            "Drag the box to move it, or drag a corner to resize it.",
          )}
        />
      )}
      <Button
        variant="secondary"
        leftSection={icon}
        onClick={placement.place}
        disabled={disabled}
      >
        {placed
          ? t("certSign.appearance.placement.rePlace", "Re-place the signature")
          : t("certSign.appearance.placement.place", "Place on the page")}
      </Button>
      <SignaturePage
        page={page}
        pageCount={placement.layout?.cropBoxes.length}
        info={
          placed
            ? t(
                "certSign.appearance.placement.signaturePageHint",
                "The page the signature is on. Change it to move the signature to that page.",
              )
            : t(
                "certSign.appearance.placement.cornerHintUnplaced",
                "Defaults to the bottom-right corner of this page if you don't manually place the signature.",
              )
        }
        onChange={placement.moveToPage}
        disabled={disabled}
      />
    </Stack>
  );
};

/**
 * The page the signature goes on, clamped to the document as it is typed. A cleared field keeps
 * the last page rather than jumping to page 1, and goes back to showing it when it loses focus.
 */
const SignaturePage = ({
  page,
  pageCount,
  info,
  onChange,
  disabled,
}: {
  page: number;
  pageCount: number | undefined;
  info: string;
  onChange: (page: number) => void;
  disabled: boolean;
}) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<number | string>(page);
  const [shownPage, setShownPage] = useState(page);
  if (shownPage !== page) {
    setShownPage(page);
    setDraft(page);
  }
  return (
    <NumberInput
      {...infoLabelProps(
        t("certSign.appearance.placement.signaturePage", "Signature page"),
        info,
      )}
      size="sm"
      value={draft}
      onChange={(value) => {
        if (typeof value !== "number") {
          setDraft(value);
          return;
        }
        const clamped = Math.min(Math.max(value, 1), pageCount ?? value);
        setDraft(clamped);
        onChange(clamped);
      }}
      onBlur={() => setDraft(page)}
      min={1}
      max={pageCount}
      clampBehavior="none"
      allowDecimal={false}
      allowNegative={false}
      disabled={disabled}
    />
  );
};

/**
 * A field chosen where its list cannot be shown, as from a saved automation. The
 * request signs into the field and ignores the page, so the page is not offered.
 */
const ChosenField = ({
  fieldName,
  onUseCustom,
  disabled,
}: {
  fieldName: string;
  onUseCustom: () => void;
  disabled: boolean;
}) => {
  const { t } = useTranslation();
  return (
    <Banner
      tone="neutral"
      icon={<Icon name="signature" size={16} />}
      title={t(
        "certSign.appearance.placement.chosenField",
        "Signs into the field “{{field}}”",
        { field: fieldName },
      )}
      action={
        <Button
          variant="secondary"
          size="sm"
          onClick={onUseCustom}
          disabled={disabled}
        >
          {t(
            "certSign.appearance.placement.useCustomPosition",
            "Use custom position",
          )}
        </Button>
      }
    />
  );
};

/** The page for the default box, which the backend always puts in the bottom-right corner. */
const CornerPage = ({
  parameters,
  onParameterChange,
  disabled,
}: SectionProps) => {
  const { t } = useTranslation();
  return (
    <NumberInput
      {...infoLabelProps(
        t("certSign.appearance.placement.page", "Page"),
        t(
          "certSign.appearance.placement.cornerHint",
          "The signature goes in the bottom-right corner of this page.",
        ),
      )}
      size="sm"
      value={parameters.pageNumber}
      onChange={(value) =>
        onParameterChange("pageNumber", typeof value === "number" ? value : 1)
      }
      min={1}
      disabled={disabled}
    />
  );
};

export default SignaturePlacementSettings;
