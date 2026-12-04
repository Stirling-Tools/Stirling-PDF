/**
 * AddPageNumbersAppearanceSettings - Customize Appearance step
 */

import { Stack, Select, TextInput, NumberInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { AddPageNumbersParameters } from "@editor/components/tools/addPageNumbers/useAddPageNumbersParameters";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { Z_INDEX_AUTOMATE_DROPDOWN } from "@editor/styles/zIndex";

interface AddPageNumbersAppearanceSettingsProps {
  parameters: AddPageNumbersParameters;
  onParameterChange: <K extends keyof AddPageNumbersParameters>(
    key: K,
    value: AddPageNumbersParameters[K],
  ) => void;
  disabled?: boolean;
}

const AddPageNumbersAppearanceSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: AddPageNumbersAppearanceSettingsProps) => {
  const { t } = useTranslation();

  return (
    <Stack gap="md">
      <Select
        {...infoLabelProps(
          t("addPageNumbers.selectText.2", "Margin"),
          t(
            "marginTooltip",
            "Distance between the page number and the edge of the page.",
          ),
        )}
        value={parameters.customMargin}
        onChange={(v) =>
          onParameterChange(
            "customMargin",
            (v as AddPageNumbersParameters["customMargin"]) || "medium",
          )
        }
        data={[
          { value: "small", label: t("sizes.small", "Small") },
          { value: "medium", label: t("sizes.medium", "Medium") },
          { value: "large", label: t("sizes.large", "Large") },
          { value: "x-large", label: t("sizes.x-large", "Extra Large") },
        ]}
        disabled={disabled}
        comboboxProps={{
          withinPortal: true,
          zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
        }}
      />

      <NumberInput
        {...infoLabelProps(
          t("addPageNumbers.fontSize", "Font Size"),
          t(
            "fontSizeTooltip",
            "Size of the page number text in points. Larger numbers create bigger text.",
          ),
        )}
        value={parameters.fontSize}
        onChange={(v) =>
          onParameterChange("fontSize", typeof v === "number" ? v : 12)
        }
        min={1}
        disabled={disabled}
      />

      <NumberInput
        {...infoLabelProps(
          t("addPageNumbers.zeroPad", "Zero-pad Width (Bates Stamping)"),
          t(
            "addPageNumbers.zeroPadTooltip",
            "Zero-pad (Bates Stamp) page numbers to this width (e.g. 3 => 001). Set 0 to disable. Available for numeric page numbers only.",
          ),
        )}
        value={parameters.zeroPad}
        onChange={(v) =>
          onParameterChange("zeroPad", typeof v === "number" ? v : 0)
        }
        min={0}
        disabled={
          disabled || (parameters.numberFormat ?? "numeric") !== "numeric"
        }
      />

      <Select
        label={t("addPageNumbers.fontName", "Font Type")}
        value={parameters.fontType}
        onChange={(v) =>
          onParameterChange(
            "fontType",
            (v as AddPageNumbersParameters["fontType"]) || "Times",
          )
        }
        data={[
          { value: "Times", label: "Times Roman" },
          { value: "Helvetica", label: "Helvetica" },
          { value: "Courier", label: "Courier New" },
        ]}
        disabled={disabled}
        comboboxProps={{
          withinPortal: true,
          zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
        }}
      />

      <Select
        {...infoLabelProps(
          t("addPageNumbers.numberFormat", "Number Format"),
          t(
            "addPageNumbers.numberFormatTooltip",
            "Choose Arabic numerals, Roman numerals, or alphabetic letters. The format applies to {n} and {total}.",
          ),
        )}
        value={parameters.numberFormat ?? "numeric"}
        onChange={(v) =>
          onParameterChange(
            "numberFormat",
            (v as AddPageNumbersParameters["numberFormat"]) || "numeric",
          )
        }
        data={[
          {
            value: "numeric",
            label: t("addPageNumbers.numberFormatNumeric", "Numeric (1, 2, 3)"),
          },
          {
            value: "roman-lowercase",
            label: t(
              "addPageNumbers.numberFormatRomanLowercase",
              "Roman lowercase (i, ii, iii)",
            ),
          },
          {
            value: "roman-uppercase",
            label: t(
              "addPageNumbers.numberFormatRomanUppercase",
              "Roman uppercase (I, II, III)",
            ),
          },
          {
            value: "alpha-lowercase",
            label: t(
              "addPageNumbers.numberFormatAlphabeticLowercase",
              "Alphabetic lowercase (a, b, c)",
            ),
          },
          {
            value: "alpha-uppercase",
            label: t(
              "addPageNumbers.numberFormatAlphabeticUppercase",
              "Alphabetic uppercase (A, B, C)",
            ),
          },
        ]}
        disabled={disabled}
        comboboxProps={{
          withinPortal: true,
          zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
        }}
      />

      <TextInput
        {...infoLabelProps(
          t("addPageNumbers.selectText.6", "Custom Text Format"),
          t(
            "customTextTooltip",
            'Optional custom format for page numbers. Use {n} for the page number and {total} for the total pages; both follow the selected number format. Example: "Page {n} of {total}".',
          ),
        )}
        value={parameters.customText || ""}
        onChange={(e) => onParameterChange("customText", e.currentTarget.value)}
        placeholder={t(
          "addPageNumbers.customNumberDesc",
          'e.g., "Page {n}" or leave blank for just numbers',
        )}
        disabled={disabled}
      />
    </Stack>
  );
};

export default AddPageNumbersAppearanceSettings;
