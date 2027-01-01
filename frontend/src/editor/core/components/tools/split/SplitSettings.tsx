import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import {
  Stack,
  TextInput,
  Checkbox,
  Anchor,
  Text,
  Select,
} from "@mantine/core";
import { Icon } from "@editor/ui/Icon";
import { useTranslation } from "react-i18next";
import { SPLIT_METHODS } from "@editor/constants/splitConstants";
import {
  SplitParameters,
  defaultParameters,
} from "@editor/hooks/tools/split/useSplitParameters";
import { Z_INDEX_AUTOMATE_DROPDOWN } from "@editor/styles/zIndex";
import { orderPaperSizeOptions } from "@editor/utils/paperSize";

export interface SplitSettingsProps {
  parameters: SplitParameters;
  onParameterChange: <K extends keyof SplitParameters>(
    key: K,
    value: SplitParameters[K],
  ) => void;
  disabled?: boolean;
}

const SplitSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: SplitSettingsProps) => {
  const { t } = useTranslation();

  const renderByPagesForm = () => (
    <TextInput
      label={t("split.splitPages", "Pages")}
      placeholder={t("pageSelectionPrompt", "e.g. 1,3,5-10")}
      value={parameters.pages}
      onChange={(e) => onParameterChange("pages", e.target.value)}
      disabled={disabled}
    />
  );

  const renderBySectionsForm = () => {
    const bookletScan = parameters.splitMode === "BOOKLET_SCAN";
    return (
      <Stack gap="sm">
        {!bookletScan && (
          <>
            <TextInput
              label={t(
                "split-by-sections.horizontal.label",
                "Horizontal Divisions",
              )}
              type="number"
              min="0"
              max="300"
              value={parameters.hDiv}
              onChange={(e) => onParameterChange("hDiv", e.target.value)}
              placeholder={t(
                "split-by-sections.horizontal.placeholder",
                "Enter number of horizontal divisions",
              )}
              disabled={disabled}
            />
            <TextInput
              label={t(
                "split-by-sections.vertical.label",
                "Vertical Divisions",
              )}
              type="number"
              min="0"
              max="300"
              value={parameters.vDiv}
              onChange={(e) => onParameterChange("vDiv", e.target.value)}
              placeholder={t(
                "split-by-sections.vertical.placeholder",
                "Enter number of vertical divisions",
              )}
              disabled={disabled}
            />
          </>
        )}
        <Select
          label={t("split-by-sections.splitMode.label", "Split Mode")}
          value={parameters.splitMode || "SPLIT_ALL"}
          onChange={(value) =>
            onParameterChange("splitMode", value || "SPLIT_ALL")
          }
          data={[
            {
              value: "SPLIT_ALL",
              label: t(
                "split-by-sections.splitMode.splitAll",
                "Split all pages",
              ),
            },
            {
              value: "SPLIT_ALL_EXCEPT_FIRST",
              label: t(
                "split-by-sections.splitMode.splitAllExceptFirst",
                "Split all except first",
              ),
            },
            {
              value: "SPLIT_ALL_EXCEPT_LAST",
              label: t(
                "split-by-sections.splitMode.splitAllExceptLast",
                "Split all except last",
              ),
            },
            {
              value: "SPLIT_ALL_EXCEPT_FIRST_AND_LAST",
              label: t(
                "split-by-sections.splitMode.splitAllExceptFirstAndLast",
                "Split all except first and last",
              ),
            },
            {
              value: "CUSTOM",
              label: t("split-by-sections.splitMode.custom", "Custom pages"),
            },
            {
              value: "BOOKLET_SCAN",
              label: t(
                "split-by-sections.splitMode.bookletScan",
                "Booklet scan (re-order pages)",
              ),
            },
          ]}
          disabled={disabled}
          comboboxProps={{
            withinPortal: true,
            zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
          }}
        />
        {bookletScan && (
          <Text size="xs" c="dimmed">
            {t(
              "split-by-sections.splitMode.bookletScanHint",
              "Splits each scanned spread into its left and right halves, then re-orders them into reading order. Divisions are ignored; keep 'Merge sections into one PDF' checked for a single PDF.",
            )}
          </Text>
        )}
        {parameters.splitMode === "CUSTOM" && (
          <TextInput
            label={t(
              "split-by-sections.customPages.label",
              "Custom Page Numbers",
            )}
            placeholder={t(
              "split-by-sections.customPages.placeholder",
              "e.g. 2,4,6",
            )}
            value={parameters.customPages || ""}
            onChange={(e) => onParameterChange("customPages", e.target.value)}
            disabled={disabled}
          />
        )}
        <Checkbox
          label={t("split-by-sections.merge", "Merge sections into one PDF")}
          checked={parameters.merge}
          onChange={(e) => onParameterChange("merge", e.currentTarget.checked)}
          disabled={disabled}
        />
      </Stack>
    );
  };

  const renderSplitValueForm = () => {
    let label, placeholder;

    switch (parameters.method) {
      case SPLIT_METHODS.BY_SIZE:
        label = t("split.value.fileSize.label", "File Size");
        placeholder = t("split.value.fileSize.placeholder", "e.g. 10MB, 500KB");
        break;
      case SPLIT_METHODS.BY_PAGE_COUNT:
        label = t("split.value.pageCount.label", "Pages per File");
        placeholder = t("split.value.pageCount.placeholder", "e.g. 5, 10");
        break;
      case SPLIT_METHODS.BY_DOC_COUNT:
        label = t("split.value.docCount.label", "Number of Files");
        placeholder = t("split.value.docCount.placeholder", "e.g. 3, 5");
        break;
      default:
        label = t("split-by-size-or-count.value.label", "Split Value");
        placeholder = t(
          "split-by-size-or-count.value.placeholder",
          "e.g. 10MB or 5 pages",
        );
    }

    return (
      <TextInput
        label={label}
        placeholder={placeholder}
        value={parameters.splitValue}
        onChange={(e) => onParameterChange("splitValue", e.target.value)}
        disabled={disabled}
      />
    );
  };

  const renderByChaptersForm = () => (
    <Stack gap="sm">
      <TextInput
        label={t("splitByChapters.bookmarkLevel", "Bookmark Level")}
        type="number"
        value={parameters.bookmarkLevel}
        onChange={(e) => onParameterChange("bookmarkLevel", e.target.value)}
        disabled={disabled}
      />
      <Checkbox
        label={t("splitByChapters.includeMetadata", "Include Metadata")}
        checked={parameters.includeMetadata}
        onChange={(e) =>
          onParameterChange("includeMetadata", e.currentTarget.checked)
        }
        disabled={disabled}
      />
      <Checkbox
        label={t(
          "splitByChapters.allowDuplicates",
          "Allow Duplicate Bookmarks",
        )}
        checked={parameters.allowDuplicates}
        onChange={(e) =>
          onParameterChange("allowDuplicates", e.currentTarget.checked)
        }
        disabled={disabled}
      />
    </Stack>
  );

  const renderByPageDividerForm = () => (
    <Stack gap="sm">
      <Anchor
        href="https://stirlingpdf.io/files/Auto%20Splitter%20Divider%20(with%20instructions).pdf"
        target="_blank"
        size="sm"
        style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
      >
        <Icon name="download" size="2rem" />
        {t(
          "autoSplitPDF.dividerDownload2",
          "Download 'Auto Splitter Divider (with instructions).pdf'",
        )}
      </Anchor>

      <Checkbox
        {...infoLabelProps(
          t("autoSplitPDF.duplexMode", "Duplex mode"),
          t(
            "autoSplitPDF.duplexModeDesc",
            "Turn on when the pages were scanned front and back.",
          ),
        )}
        checked={parameters.duplexMode}
        onChange={(e) =>
          onParameterChange("duplexMode", e.currentTarget.checked)
        }
        disabled={disabled}
      />
    </Stack>
  );

  const renderByPosterForm = () => (
    <Stack gap="sm">
      <Select
        {...infoLabelProps(
          t("split.poster.pageSize.label", "Target Page Size"),
          t(
            "split.poster.pageSize.description",
            "Size of output pages for printing",
          ),
        )}
        value={parameters.pageSize || defaultParameters.pageSize}
        onChange={(value) =>
          onParameterChange("pageSize", value || defaultParameters.pageSize)
        }
        data={orderPaperSizeOptions([
          {
            value: "A4",
            label: t("split.poster.pageSize.options.a4", "A4 (210 × 297 mm)"),
          },
          {
            value: "Letter",
            label: t(
              "split.poster.pageSize.options.letter",
              "Letter (8.5 × 11 in)",
            ),
          },
          {
            value: "A3",
            label: t("split.poster.pageSize.options.a3", "A3 (297 × 420 mm)"),
          },
          {
            value: "A5",
            label: t("split.poster.pageSize.options.a5", "A5 (148 × 210 mm)"),
          },
          {
            value: "Legal",
            label: t(
              "split.poster.pageSize.options.legal",
              "Legal (8.5 × 14 in)",
            ),
          },
          {
            value: "Tabloid",
            label: t(
              "split.poster.pageSize.options.tabloid",
              "Tabloid (11 × 17 in)",
            ),
          },
        ])}
        disabled={disabled}
        comboboxProps={{
          withinPortal: true,
          zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
        }}
      />
      <TextInput
        {...infoLabelProps(
          t("split.poster.xFactor.label", "Horizontal Divisions"),
          t(
            "split.poster.xFactor.description",
            "Number of columns to split each page into",
          ),
        )}
        type="number"
        min="1"
        max="10"
        value={parameters.xFactor || 2}
        onChange={(e) => onParameterChange("xFactor", e.target.value)}
        placeholder="2"
        disabled={disabled}
      />
      <TextInput
        {...infoLabelProps(
          t("split.poster.yFactor.label", "Vertical Divisions"),
          t(
            "split.poster.yFactor.description",
            "Number of rows to split each page into",
          ),
        )}
        type="number"
        min="1"
        max="10"
        value={parameters.yFactor || 2}
        onChange={(e) => onParameterChange("yFactor", e.target.value)}
        placeholder="2"
        disabled={disabled}
      />
      <Checkbox
        label={t("split.poster.rightToLeft", "Split right-to-left")}
        checked={parameters.rightToLeft || false}
        onChange={(e) =>
          onParameterChange("rightToLeft", e.currentTarget.checked)
        }
        disabled={disabled}
      />
    </Stack>
  );

  // Don't render anything if no method is selected
  if (!parameters.method) {
    return (
      <Stack gap="sm">
        <Text c="dimmed" ta="center">
          {t(
            "split.settings.selectMethodFirst",
            "Please select a split method first",
          )}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      {/* Method-Specific Form */}
      {parameters.method === SPLIT_METHODS.BY_PAGES && renderByPagesForm()}
      {parameters.method === SPLIT_METHODS.BY_SECTIONS &&
        renderBySectionsForm()}
      {(parameters.method === SPLIT_METHODS.BY_SIZE ||
        parameters.method === SPLIT_METHODS.BY_PAGE_COUNT ||
        parameters.method === SPLIT_METHODS.BY_DOC_COUNT) &&
        renderSplitValueForm()}
      {parameters.method === SPLIT_METHODS.BY_CHAPTERS &&
        renderByChaptersForm()}
      {parameters.method === SPLIT_METHODS.BY_PAGE_DIVIDER &&
        renderByPageDividerForm()}
      {parameters.method === SPLIT_METHODS.BY_POSTER && renderByPosterForm()}
    </Stack>
  );
};

export default SplitSettings;
