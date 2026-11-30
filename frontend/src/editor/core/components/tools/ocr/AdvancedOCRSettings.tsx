import React from "react";
import { Stack, Checkbox } from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  OCRParameters,
  setAdditionalOption,
} from "@editor/hooks/tools/ocr/useOCRParameters";

interface AdvancedOCRSettingsProps {
  parameters: OCRParameters;
  onParameterChange: <K extends keyof OCRParameters>(
    key: K,
    value: OCRParameters[K],
  ) => void;
  disabled?: boolean;
}

const AdvancedOCRSettings: React.FC<AdvancedOCRSettingsProps> = ({
  parameters,
  onParameterChange,
  disabled = false,
}) => {
  const { t } = useTranslation();

  const additionalOptions = [
    {
      value: "sidecar",
      label: t(
        "ocr.settings.advancedOptions.sidecar",
        "Also save as a Plain Text file",
      ),
    },
    {
      value: "clean",
      label: t(
        "ocr.settings.advancedOptions.clean",
        "Remove scan noise before OCR",
      ),
    },
    {
      value: "cleanFinal",
      label: t(
        "ocr.settings.advancedOptions.cleanFinal",
        "Remove scan noise from output pages",
      ),
    },
  ];

  return (
    <Stack gap="sm">
      {additionalOptions.map((option) => (
        <Checkbox
          key={option.value}
          label={option.label}
          checked={parameters.additionalOptions.includes(option.value)}
          onChange={(event) =>
            onParameterChange(
              "additionalOptions",
              setAdditionalOption(
                parameters.additionalOptions,
                option.value,
                event.currentTarget.checked,
              ),
            )
          }
          disabled={disabled}
          size="sm"
        />
      ))}
      <Checkbox
        label={t(
          "ocr.settings.compatibilityMode.label",
          "Improve compatibility with older PDF readers",
        )}
        checked={parameters.ocrRenderType === "sandwich"}
        onChange={(event) =>
          onParameterChange(
            "ocrRenderType",
            event.currentTarget.checked ? "sandwich" : "hocr",
          )
        }
        disabled={disabled}
        size="sm"
      />
    </Stack>
  );
};

export default AdvancedOCRSettings;
