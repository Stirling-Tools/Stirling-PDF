import { Stack, Checkbox } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ConvertParameters } from "@editor/hooks/tools/convert/useConvertParameters";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";

interface ConvertToCsvSettingsProps {
  parameters: ConvertParameters;
  onParameterChange: <K extends keyof ConvertParameters>(
    key: K,
    value: ConvertParameters[K],
  ) => void;
  disabled?: boolean;
}

const ConvertToCsvSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: ConvertToCsvSettingsProps) => {
  const { t } = useTranslation();

  return (
    <Stack gap="sm" data-testid="csv-output-settings">
      <Checkbox
        data-testid="csv-single-file"
        {...infoLabelProps(
          t("convert.csvOptions.singleFile", "All tables in one file"),
          t(
            "convert.csvOptions.singleFileDesc",
            "Put every table in one CSV, with a blank line between tables. When off, each table is its own CSV, zipped when there are several.",
          ),
        )}
        checked={parameters.pdfToCsvOptions.singleFile}
        onChange={(event) =>
          onParameterChange("pdfToCsvOptions", {
            singleFile: event.currentTarget.checked,
          })
        }
        disabled={disabled}
      />
    </Stack>
  );
};

export default ConvertToCsvSettings;
