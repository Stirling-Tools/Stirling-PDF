import { Stack, Divider } from "@mantine/core";
import { OCRParameters } from "@editor/hooks/tools/ocr/useOCRParameters";
import OCRSettings from "@editor/components/tools/ocr/OCRSettings";
import AdvancedOCRSettings from "@editor/components/tools/ocr/AdvancedOCRSettings";

interface OCRAutomationSettingsProps {
  parameters: OCRParameters;
  onParameterChange: <K extends keyof OCRParameters>(
    key: K,
    value: OCRParameters[K],
  ) => void;
  disabled?: boolean;
}

const OCRAutomationSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: OCRAutomationSettingsProps) => (
  <Stack gap="md">
    <OCRSettings
      parameters={parameters}
      onParameterChange={onParameterChange}
      disabled={disabled}
    />

    <Divider />

    <AdvancedOCRSettings
      advancedOptions={parameters.additionalOptions}
      ocrRenderType={parameters.ocrRenderType}
      onParameterChange={onParameterChange}
      disabled={disabled}
    />
  </Stack>
);

export default OCRAutomationSettings;
