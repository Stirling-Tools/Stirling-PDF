import { Select } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ConvertParameters } from "@editor/hooks/tools/convert/useConvertParameters";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import {
  TABLE_DETECTION_LEVELS,
  type TableDetection,
} from "@editor/constants/convertConstants";
import { Z_INDEX_AUTOMATE_DROPDOWN } from "@editor/styles/zIndex";

interface ConvertTableDetectionSettingsProps {
  parameters: ConvertParameters;
  onParameterChange: <K extends keyof ConvertParameters>(
    key: K,
    value: ConvertParameters[K],
  ) => void;
  disabled?: boolean;
}

const isTableDetection = (value: string | null): value is TableDetection =>
  TABLE_DETECTION_LEVELS.some((level) => level === value);

const ConvertTableDetectionSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: ConvertTableDetectionSettingsProps) => {
  const { t } = useTranslation();

  return (
    <Select
      data-testid="table-detection"
      {...infoLabelProps(
        t("convert.tableOptions.detection", "Table detection"),
        t(
          "convert.tableOptions.detectionDesc",
          "How sure a grid must look before it counts as a table. Strict leaves out more page headers, letterheads and chart labels; Lenient catches more small tables, along with more of those.",
        ),
      )}
      value={parameters.tableOptions.detection}
      onChange={(value) => {
        if (isTableDetection(value)) {
          onParameterChange("tableOptions", { detection: value });
        }
      }}
      allowDeselect={false}
      disabled={disabled}
      data={[
        {
          value: "STRICT",
          label: t(
            "convert.tableOptions.strict",
            "Strict: fewest false tables",
          ),
        },
        {
          value: "BALANCED",
          label: t("convert.tableOptions.balanced", "Balanced (recommended)"),
        },
        {
          value: "LENIENT",
          label: t(
            "convert.tableOptions.lenient",
            "Lenient: finds the most tables",
          ),
        },
      ]}
      comboboxProps={{
        withinPortal: true,
        zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
      }}
    />
  );
};

export default ConvertTableDetectionSettings;
