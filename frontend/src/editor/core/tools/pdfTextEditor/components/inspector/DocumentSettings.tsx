import { Box, Switch } from "@mantine/core";
import { useTranslation } from "react-i18next";
import ButtonSelector from "@editor/components/shared/ButtonSelector";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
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
  const rulersLabel = t("pdfTextEditor.sidebar.rulers", "Rulers and guides");
  const rulersText = t(
    "pdfTextEditor.document.tooltip.rulersText",
    "Rulers along the page edges, and guides that show when things line up as you move them.",
  );
  return (
    <Switch
      {...infoLabelProps(rulersLabel, rulersText, {
        header: { title: rulersLabel },
        tips: [{ description: rulersText }],
      })}
      checked={showRulers}
      onChange={(event) => onSetShowRulers(event.currentTarget.checked)}
      // Mantine stretches the hidden input over the label too, where it would
      // swallow the (i)'s hover; keep it to the track.
      styles={{
        input: { width: "var(--switch-width)", height: "var(--switch-height)" },
      }}
    />
  );
}

/** How the document is read, and how new text boxes size. */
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
  const groupingLabel = t(
    "pdfTextEditor.sidebar.textGrouping",
    "Text grouping",
  );
  const groupingText = t(
    "pdfTextEditor.document.tooltip.groupingText",
    "How the page's lines become text boxes. Changing this re-reads the document and clears undo history.",
  );
  const widthLabel = t(
    "pdfTextEditor.sidebar.textBoxWidth",
    "New text box width",
  );
  const widthText = t(
    "pdfTextEditor.document.tooltip.widthText",
    "How a text box you add sizes itself as you type.",
  );
  return (
    <>
      <Box data-testid="pdf-editor-grouping-mode-control">
        <ButtonSelector
          {...infoLabelProps(groupingLabel, groupingText, {
            header: { title: groupingLabel },
            tips: [
              {
                description: groupingText,
                bullets: [
                  t(
                    "pdfTextEditor.document.tooltip.groupingAuto",
                    "Auto: lines spaced evenly become one paragraph",
                  ),
                  t(
                    "pdfTextEditor.document.tooltip.groupingLine",
                    "Line: every line is its own text box",
                  ),
                ],
              },
            ],
          })}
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
          {...infoLabelProps(widthLabel, widthText, {
            header: { title: widthLabel },
            tips: [
              {
                description: widthText,
                bullets: [
                  t(
                    "pdfTextEditor.document.tooltip.widthGrow",
                    "Grow: the box widens as you type, up to the page edge",
                  ),
                  t(
                    "pdfTextEditor.document.tooltip.widthWrap",
                    "Wrap: the box keeps its width and flows onto new lines",
                  ),
                ],
              },
            ],
          })}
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
