import { useState } from "react";
import { Group, Stack, Text, NumberInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { CertSignStampPlacement } from "@editor/hooks/tools/certSign/useCertSignStampPlacement";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { SignatureFieldList } from "@editor/components/shared/signatureFields/SignatureFieldList";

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
      ) : placement ? (
        <PlaceOnPage
          placement={placement}
          parameters={parameters}
          onParameterChange={onParameterChange}
          disabled={disabled}
        />
      ) : (
        <CornerPage
          label={t(
            "certSign.appearance.placement.cornerPageOnly",
            "Bottom-right corner of page",
          )}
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
        label={t(
          "certSign.appearance.placement.cornerPage",
          "Otherwise, the bottom-right corner of page",
        )}
        parameters={parameters}
        onParameterChange={onParameterChange}
        disabled={disabled}
      />
    </Stack>
  );
};

const CornerPage = ({
  label,
  parameters,
  onParameterChange,
  disabled,
}: SectionProps & { label: string }) => {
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

export default SignaturePlacementSettings;
