import { Stack, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@editor/ui/Checkbox";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { validatePageNumbers } from "@editor/utils/pageSelection";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import type { CropParameters } from "@editor/hooks/tools/crop/useCropParameters";

type PageScope = "all" | "selected";

interface CropPageSelectionProps {
  parameters: Pick<
    CropParameters,
    "applyToAll" | "pageNumbers" | "overwriteExistingCrops"
  >;
  onParameterChange: <K extends keyof CropParameters>(
    key: K,
    value: CropParameters[K],
  ) => void;
  disabled?: boolean;
}

const CropPageSelection = ({
  parameters,
  onParameterChange,
  disabled = false,
}: CropPageSelectionProps) => {
  const { t } = useTranslation();
  const [debouncedPages] = useDebouncedValue(parameters.pageNumbers, 300);

  const trimmed = debouncedPages.trim();
  const error =
    trimmed.length > 0 && !validatePageNumbers(trimmed)
      ? t(
          "crop.pageNumbers.error",
          "Invalid page selection. Use e.g. 1, 3, 5-8.",
        )
      : undefined;

  return (
    <Stack gap="xs">
      <SegmentedControl<PageScope>
        fullWidth
        ariaLabel={t("crop.pageScope.label", "Pages to crop")}
        value={parameters.applyToAll ? "all" : "selected"}
        onChange={(scope) => onParameterChange("applyToAll", scope === "all")}
        options={[
          { value: "all", label: t("crop.pageScope.all", "Apply to all") },
          {
            value: "selected",
            label: t("crop.pageScope.selected", "Apply to selected"),
          },
        ]}
        disabled={disabled}
      />
      {!parameters.applyToAll && (
        <TextInput
          {...infoLabelProps(
            t("crop.pageNumbers.label", "Pages to Crop"),
            t(
              "crop.pageNumbers.description",
              "Page numbers and ranges to crop, e.g. 1, 3, 5-8.",
            ),
          )}
          value={parameters.pageNumbers}
          onChange={(event) =>
            onParameterChange("pageNumbers", event.currentTarget.value)
          }
          placeholder={t("crop.pageNumbers.placeholder", "e.g. 1, 3, 5-8")}
          error={error}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
        />
      )}
      <Checkbox
        label={t("crop.overwrite", "Overwrite current crop boundaries")}
        checked={parameters.overwriteExistingCrops}
        onChange={(event) =>
          onParameterChange(
            "overwriteExistingCrops",
            event.currentTarget.checked,
          )
        }
        disabled={disabled}
      />
    </Stack>
  );
};

export default CropPageSelection;
