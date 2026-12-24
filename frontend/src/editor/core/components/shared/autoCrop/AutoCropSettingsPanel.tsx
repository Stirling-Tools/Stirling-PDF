import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Checkbox } from "@editor/ui/Checkbox";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import type {
  AutoCropMargin,
  AutoCropOptions,
  AutoCropPages,
} from "@editor/services/autoCropService";
import styles from "@editor/components/shared/autoCrop/AutoCropSettingsPanel.module.css";

interface AutoCropSettingsPanelProps {
  options: AutoCropOptions;
  onOptionsChange: (options: AutoCropOptions) => void;
  /** How many pages are selected. Omit where there is no page selection, and the Pages choice is left out. */
  selectedCount?: number;
  running: boolean;
  onRun: () => void;
}

/**
 * The Auto crop settings and their Run button, for a popover. Stops pointer
 * events at its edge: a portalled popover is still a React child of whatever
 * opened it, and clicks inside must not reach that.
 */
export function AutoCropSettingsPanel({
  options,
  onOptionsChange,
  selectedCount,
  running,
  onRun,
}: AutoCropSettingsPanelProps) {
  const { t } = useTranslation();
  const set = (change: Partial<AutoCropOptions>) =>
    onOptionsChange({ ...options, ...change });
  const pages: AutoCropPages =
    options.pages === "selected" && !selectedCount ? "all" : options.pages;
  const marginLabel = t("pageTracks.autoCrop.margin", "Margin");
  const furnitureLabel = t(
    "pageTracks.autoCrop.furniture",
    "Headers and page numbers",
  );
  const pagesLabel = t("pageTracks.autoCrop.pages", "Pages");

  return (
    <div
      className={styles.panel}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <span className={styles.title}>
        {t("pageTracks.autoCrop.title", "Auto crop")}
      </span>

      <span className={styles.label}>{marginLabel}</span>
      <SegmentedControl<AutoCropMargin>
        fullWidth
        size="xs"
        value={options.margin}
        onChange={(margin) => set({ margin })}
        ariaLabel={marginLabel}
        options={[
          { value: "small", label: t("pageTracks.autoCrop.small", "Small") },
          { value: "medium", label: t("pageTracks.autoCrop.medium", "Medium") },
          { value: "large", label: t("pageTracks.autoCrop.large", "Large") },
        ]}
      />

      <span className={styles.label}>{furnitureLabel}</span>
      <SegmentedControl<AutoCropOptions["furniture"]>
        fullWidth
        size="xs"
        value={options.furniture}
        onChange={(furniture) => set({ furniture })}
        ariaLabel={furnitureLabel}
        options={[
          { value: "pin", label: t("pageTracks.autoCrop.keep", "Keep") },
          { value: "drop", label: t("pageTracks.autoCrop.drop", "Crop out") },
        ]}
      />

      {selectedCount !== undefined && (
        <>
          <span className={styles.label}>{pagesLabel}</span>
          <SegmentedControl<AutoCropPages>
            fullWidth
            size="xs"
            value={pages}
            onChange={(next) => set({ pages: next })}
            ariaLabel={pagesLabel}
            options={[
              {
                value: "all",
                label: t("pageTracks.autoCrop.allPages", "All"),
              },
              {
                value: "selected",
                label: t(
                  "pageTracks.autoCrop.selectedPages",
                  "Selected ({{count}})",
                  { count: selectedCount },
                ),
                disabled: selectedCount === 0,
              },
            ]}
          />
        </>
      )}

      <Checkbox
        className={styles.overwrite}
        label={t("pageTracks.autoCrop.overwrite", "Overwrite existing crops")}
        checked={options.overwrite}
        onChange={(event) => set({ overwrite: event.currentTarget.checked })}
      />

      <div className={styles.footer}>
        <Button size="sm" disabled={running} onClick={onRun}>
          {t("pageTracks.autoCrop.run", "Run")}
        </Button>
      </div>
    </div>
  );
}
