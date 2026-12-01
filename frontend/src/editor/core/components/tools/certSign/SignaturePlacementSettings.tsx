import { useState } from "react";
import { Group, Stack, NumberInput, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { CertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { SignatureFieldList } from "@editor/components/shared/signatureFields/SignatureFieldList";
import { SignaturePositionPreview } from "@editor/components/tools/certSign/SignaturePositionPreview";
import type { StampPosition } from "@editor/services/signatureFieldLayout";

interface SignaturePlacementSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
  /** Field choice and on-page placement; absent where no single document is open. */
  placement?: CertSignStampPlacement;
  /** The document being signed, for the page preview behind the position grid. */
  file?: File | null;
}

type SectionProps = Omit<
  SignaturePlacementSettingsProps,
  "disabled" | "placement" | "file"
> & { disabled: boolean };

type Position = "field" | "custom";

const SignaturePlacementSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  placement,
  file,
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
      ) : placement ? (
        <CustomPosition
          placement={placement}
          file={file ?? null}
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

type CustomMode = "place" | "choose";

const CustomPosition = ({
  placement,
  file,
  parameters,
  onParameterChange,
  disabled,
}: SectionProps & {
  placement: CertSignStampPlacement;
  file: File | null;
}) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<CustomMode>(
    placement.placedPage !== null ? "place" : "choose",
  );
  const [spot, setSpot] = useState<StampPosition>("bottom-right");
  const pageCount = placement.layout?.cropBoxes.length;
  const pageIndex = parameters.pageNumber - 1;
  const cropBox = placement.layout?.cropBoxes[pageIndex];

  const changeMode = (next: CustomMode) => {
    setMode(next);
    setSpot("bottom-right");
    placement.remove();
    if (next === "place") placement.place();
  };

  const changePage = (page: number) => {
    onParameterChange("pageNumber", page);
    if (placement.placedPage !== null) placement.placeAt(spot, page);
  };

  return (
    <Stack gap="sm">
      <SegmentedControl<CustomMode>
        fullWidth
        size="sm"
        value={mode}
        onChange={changeMode}
        disabled={disabled}
        ariaLabel={t(
          "certSign.appearance.position.how",
          "How to position the signature",
        )}
        options={[
          {
            value: "place",
            label: t("certSign.appearance.position.place", "Place signature"),
          },
          {
            value: "choose",
            label: t("certSign.appearance.position.choose", "Choose location"),
          },
        ]}
      />
      {mode === "place" ? (
        <PlaceOnPage
          placement={placement}
          parameters={parameters}
          disabled={disabled}
        />
      ) : (
        <Stack gap="sm">
          <NumberInput
            label={t("certSign.appearance.placement.page", "Page")}
            size="sm"
            value={parameters.pageNumber}
            onChange={(value) => {
              if (typeof value === "number") changePage(value);
            }}
            min={1}
            max={pageCount}
            clampBehavior="strict"
            disabled={disabled}
          />
          {file && cropBox && (
            <SignaturePositionPreview
              file={file}
              pageNumber={parameters.pageNumber}
              cropBox={cropBox}
              rotation={placement.layout?.rotations[pageIndex] ?? 0}
              value={spot}
              onChange={(next) => {
                setSpot(next);
                placement.placeAt(next, parameters.pageNumber);
              }}
              stampPreview={placement.preview}
              disabled={disabled}
            />
          )}
        </Stack>
      )}
    </Stack>
  );
};

const PlaceOnPage = ({
  placement,
  parameters,
  disabled,
}: Omit<SectionProps, "onParameterChange"> & {
  placement: CertSignStampPlacement;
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
            {t(
              "certSign.appearance.placement.useCorner",
              "Back to the bottom-right corner",
            )}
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
      <Text size="xs" c="dimmed">
        {t(
          "certSign.appearance.placement.untilPlaced",
          "Until you place it, the signature goes in the bottom-right corner of page {{page}}.",
          { page: parameters.pageNumber },
        )}
      </Text>
    </Stack>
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
      label={t("certSign.appearance.placement.page", "Page")}
      description={t(
        "certSign.appearance.placement.cornerHint",
        "The signature goes in the bottom-right corner of this page.",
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
