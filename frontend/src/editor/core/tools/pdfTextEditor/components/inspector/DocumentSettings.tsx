import { Box } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { SettingsToggleRow } from "@editor/components/shared/config/SettingsToggleRow";
import ButtonSelector from "@editor/components/shared/ButtonSelector";
import type {
  GroupingMode,
  WidthMode,
} from "@editor/tools/pdfTextEditor/types";

/** Rulers and alignment guides over the pages. */
export function RulersSetting({
  showRulers,
  onSetShowRulers,
}: {
  showRulers: boolean;
  onSetShowRulers: (show: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <SettingsToggleRow
      label={t("pdfTextEditor.sidebar.rulers", "Rulers and guides")}
      checked={showRulers}
      onChange={onSetShowRulers}
    />
  );
}

/**
 * How the document is read and how new text boxes size, explained behind the
 * Document step's (i).
 */
export function ReadingSettings({
  groupingMode,
  widthMode,
  onSetGroupingMode,
  onSetWidthMode,
}: {
  groupingMode: GroupingMode;
  widthMode: WidthMode;
  onSetGroupingMode: (mode: GroupingMode) => void;
  onSetWidthMode: (mode: WidthMode) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Box data-testid="pdf-editor-grouping-mode-control">
        <ButtonSelector
          label={t("pdfTextEditor.sidebar.textGrouping", "Text grouping")}
          value={groupingMode}
          onChange={onSetGroupingMode}
          options={[
            {
              label: t("pdfTextEditor.sidebar.groupingAuto", "Auto"),
              value: "auto",
            },
            {
              label: t("pdfTextEditor.sidebar.groupingLine", "Line"),
              value: "line",
            },
          ]}
        />
      </Box>
      <Box data-testid="pdf-editor-width-mode-control">
        <ButtonSelector
          label={t("pdfTextEditor.sidebar.textBoxWidth", "New text box width")}
          value={widthMode}
          onChange={onSetWidthMode}
          options={[
            {
              label: t("pdfTextEditor.sidebar.widthGrow", "Grow"),
              value: "grow",
            },
            {
              label: t("pdfTextEditor.sidebar.widthWrap", "Wrap"),
              value: "wrap",
            },
          ]}
        />
      </Box>
    </>
  );
}
