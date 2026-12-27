import { Loader } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import type { AutoCropOptions } from "@editor/services/autoCropService";
import { HoverMenu } from "@editor/components/pageTracks/HoverMenu";
import { AutoCropSettingsPanel } from "@editor/components/shared/autoCrop/AutoCropSettingsPanel";

interface AutoCropMenuProps {
  options: AutoCropOptions;
  onOptionsChange: (options: AutoCropOptions) => void;
  selectedCount: number;
  running: boolean;
  onRun: () => void;
}

/**
 * The bar's Auto crop button: hovering (or clicking, on touch) opens a small
 * menu of its settings, which run only from the menu's Run button.
 */
export function AutoCropMenu({
  options,
  onOptionsChange,
  selectedCount,
  running,
  onRun,
}: AutoCropMenuProps) {
  const { t } = useTranslation();
  const label = running
    ? t("pageTracks.autoCrop.running", "Auto cropping…")
    : t("pageTracks.autoCrop.title", "Auto crop");

  return (
    <HoverMenu
      trigger={({ opened, toggle }) => (
        <ActionIcon
          variant="quiet"
          hover={false}
          className="workbench-bar-action-icon"
          aria-label={label}
          aria-expanded={opened}
          onClick={toggle}
        >
          {running ? (
            <Loader size="1rem" />
          ) : (
            <Icon name="crop" size="1.25rem" />
          )}
        </ActionIcon>
      )}
    >
      {({ close }) => (
        <AutoCropSettingsPanel
          options={options}
          onOptionsChange={onOptionsChange}
          selectedCount={selectedCount}
          running={running}
          onRun={() => {
            close();
            onRun();
          }}
        />
      )}
    </HoverMenu>
  );
}

export default AutoCropMenu;
