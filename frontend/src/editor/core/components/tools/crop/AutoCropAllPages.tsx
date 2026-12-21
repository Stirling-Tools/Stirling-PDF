import { useState } from "react";
import { Group, Popover } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import { AutoCropSettingsPanel } from "@editor/components/shared/autoCrop/AutoCropSettingsPanel";
import type { AutoCropOptions } from "@editor/services/autoCropService";

interface AutoCropAllPagesProps {
  options: AutoCropOptions;
  onOptionsChange: (options: AutoCropOptions) => void;
  running: boolean;
  disabled?: boolean;
  onRun: () => void;
}

/** The Crop tool's Auto crop button: opens its settings on click, and runs from their Run button. */
export function AutoCropAllPages({
  options,
  onOptionsChange,
  running,
  disabled = false,
  onRun,
}: AutoCropAllPagesProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);

  return (
    <Group gap="xs" wrap="nowrap">
      <Popover
        opened={opened}
        onChange={setOpened}
        position="bottom-start"
        withArrow
        shadow="md"
        trapFocus
        returnFocus
      >
        <Popover.Target>
          <Button
            variant="secondary"
            size="sm"
            leftSection={<Icon name="crop" size="1rem" />}
            loading={running}
            disabled={disabled}
            aria-expanded={opened}
            onClick={() => setOpened((open) => !open)}
          >
            {t("crop.autoCropAll.button", "Auto crop all pages")}
          </Button>
        </Popover.Target>
        <Popover.Dropdown>
          <AutoCropSettingsPanel
            options={options}
            onOptionsChange={onOptionsChange}
            running={running}
            onRun={() => {
              setOpened(false);
              onRun();
            }}
          />
        </Popover.Dropdown>
      </Popover>
      <InfoTooltip
        position="right"
        label={t(
          "crop.autoCropAll.info",
          "Crops each page to its own content, leaving the margin you pick. Headers, footers and page numbers stay at the edge unless you choose to crop them out. Each page gets its own crop, so pages of different layouts are all trimmed to fit.",
        )}
      />
    </Group>
  );
}
