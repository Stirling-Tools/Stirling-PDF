import { Select } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ConvertParameters } from "@editor/hooks/tools/convert/useConvertParameters";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import {
  SHEET_LAYOUTS,
  type SheetLayout,
} from "@editor/constants/convertConstants";
import { Z_INDEX_AUTOMATE_DROPDOWN } from "@editor/styles/zIndex";

interface ConvertToExcelSettingsProps {
  parameters: ConvertParameters;
  onParameterChange: <K extends keyof ConvertParameters>(
    key: K,
    value: ConvertParameters[K],
  ) => void;
  disabled?: boolean;
}

const isSheetLayout = (value: string | null): value is SheetLayout =>
  SHEET_LAYOUTS.some((layout) => layout === value);

const ConvertToExcelSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: ConvertToExcelSettingsProps) => {
  const { t } = useTranslation();

  return (
    <Select
      data-testid="excel-sheet-layout"
      {...infoLabelProps(
        t("convert.excelOptions.sheetLayout", "Sheets"),
        t(
          "convert.excelOptions.sheetLayoutDesc",
          "How the workbook is split into sheets. One sheet per table keeps each table on its own sheet; one sheet per page keeps each page together; a single sheet puts the whole document on one sheet, in page order.",
        ),
      )}
      value={parameters.pdfToExcelOptions.sheetLayout}
      onChange={(value) => {
        if (isSheetLayout(value)) {
          onParameterChange("pdfToExcelOptions", { sheetLayout: value });
        }
      }}
      allowDeselect={false}
      disabled={disabled}
      data={[
        {
          value: "TABLE",
          label: t("convert.excelOptions.perTable", "One sheet per table"),
        },
        {
          value: "PAGE",
          label: t("convert.excelOptions.perPage", "One sheet per page"),
        },
        {
          value: "SINGLE",
          label: t("convert.excelOptions.single", "Everything on one sheet"),
        },
      ]}
      comboboxProps={{
        withinPortal: true,
        zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
      }}
    />
  );
};

export default ConvertToExcelSettings;
