import React from "react";
import { Stack, Checkbox, Select } from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  OCRParameters,
  setAdditionalOption,
} from "@editor/hooks/tools/ocr/useOCRParameters";
import { Z_INDEX_AUTOMATE_DROPDOWN } from "@editor/styles/zIndex";

type ScanNoiseRemoval = "off" | "ocr" | "ocrAndOutput";

// OCRmyPDF's --clean only cleans the image Tesseract reads and --clean-final only
// the visible page, so cleaning the output alone would OCR the noisy page.
const SCAN_NOISE_FLAGS: Record<ScanNoiseRemoval, string[]> = {
  off: [],
  ocr: ["clean"],
  ocrAndOutput: ["clean", "cleanFinal"],
};

function scanNoiseRemovalOf(options: string[]): ScanNoiseRemoval {
  if (options.includes("cleanFinal")) return "ocrAndOutput";
  if (options.includes("clean")) return "ocr";
  return "off";
}

function withScanNoiseRemoval(
  options: string[],
  removal: ScanNoiseRemoval,
): string[] {
  const others = options.filter(
    (option) => option !== "clean" && option !== "cleanFinal",
  );
  return [...others, ...SCAN_NOISE_FLAGS[removal]];
}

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

  const scanNoiseOptions: { value: ScanNoiseRemoval; label: string }[] = [
    { value: "off", label: t("ocr.settings.scanNoise.off", "Off") },
    {
      value: "ocr",
      label: t("ocr.settings.scanNoise.ocr", "Before OCR only"),
    },
    {
      value: "ocrAndOutput",
      label: t(
        "ocr.settings.scanNoise.ocrAndOutput",
        "Before OCR and in output",
      ),
    },
  ];

  return (
    <Stack gap="md">
      <Select
        label={t("ocr.settings.scanNoise.label", "Remove scan noise")}
        value={scanNoiseRemovalOf(parameters.additionalOptions)}
        onChange={(value) => {
          const removal = scanNoiseOptions.find(
            (option) => option.value === value,
          );
          if (!removal) return;
          onParameterChange(
            "additionalOptions",
            withScanNoiseRemoval(parameters.additionalOptions, removal.value),
          );
        }}
        data={scanNoiseOptions}
        allowDeselect={false}
        disabled={disabled}
        comboboxProps={{
          withinPortal: true,
          zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
        }}
      />

      <Stack gap="sm">
        <Checkbox
          label={t(
            "ocr.settings.advancedOptions.sidecar",
            "Also save as a Plain Text file",
          )}
          checked={parameters.additionalOptions.includes("sidecar")}
          onChange={(event) =>
            onParameterChange(
              "additionalOptions",
              setAdditionalOption(
                parameters.additionalOptions,
                "sidecar",
                event.currentTarget.checked,
              ),
            )
          }
          disabled={disabled}
          size="sm"
        />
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
    </Stack>
  );
};

export default AdvancedOCRSettings;
