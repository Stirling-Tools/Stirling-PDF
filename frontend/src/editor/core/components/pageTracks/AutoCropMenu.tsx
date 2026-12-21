import { useEffect, useRef, useState } from "react";
import { Loader, Popover } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import type { AutoCropOptions } from "@editor/services/autoCropService";
import { AutoCropSettingsPanel } from "@editor/components/shared/autoCrop/AutoCropSettingsPanel";

interface AutoCropMenuProps {
  options: AutoCropOptions;
  onOptionsChange: (options: AutoCropOptions) => void;
  selectedCount: number;
  running: boolean;
  onRun: () => void;
}

/** Long enough to cross the gap from the button to the menu without it closing. */
const CLOSE_DELAY_MS = 200;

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
  const [opened, setOpened] = useState(false);
  const closeTimer = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const open = () => {
    cancelClose();
    setOpened(true);
  };
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(
      () => setOpened(false),
      CLOSE_DELAY_MS,
    );
  };
  useEffect(() => cancelClose, []);

  const label = running
    ? t("pageTracks.autoCrop.running", "Auto cropping…")
    : t("pageTracks.autoCrop.title", "Auto crop");

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom"
      withArrow
      shadow="md"
      offset={8}
    >
      <Popover.Target>
        <div
          style={{ display: "inline-flex" }}
          onMouseEnter={open}
          onMouseLeave={closeSoon}
        >
          <ActionIcon
            variant="quiet"
            hover={false}
            className="workbench-bar-action-icon"
            aria-label={label}
            aria-expanded={opened}
            onClick={() => (opened ? setOpened(false) : open())}
          >
            {running ? (
              <Loader size="1rem" />
            ) : (
              <Icon name="crop" size="1.25rem" />
            )}
          </ActionIcon>
        </div>
      </Popover.Target>
      <Popover.Dropdown onMouseEnter={open} onMouseLeave={closeSoon}>
        <AutoCropSettingsPanel
          options={options}
          onOptionsChange={onOptionsChange}
          selectedCount={selectedCount}
          running={running}
          onRun={() => {
            setOpened(false);
            onRun();
          }}
        />
      </Popover.Dropdown>
    </Popover>
  );
}

export default AutoCropMenu;
