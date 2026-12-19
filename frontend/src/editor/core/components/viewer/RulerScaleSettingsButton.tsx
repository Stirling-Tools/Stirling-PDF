import { useState } from "react";
import { Popover } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Icon } from "@editor/ui/Icon";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Tooltip, type TooltipProps } from "@editor/components/shared/Tooltip";
import { useMeasurements } from "@editor/contexts/MeasurementContext";
import { MeasureScaleCard } from "@editor/tools/measure/MeasureScaleCard";
import { useViewerCurrentPageIndex } from "@editor/tools/measure/useViewerCurrentPageIndex";
import type { MeasureScale } from "@editor/utils/measurementTypes";

interface RulerScaleSettingsButtonProps {
  disabled?: boolean;
  label: string;
  tooltipPosition: NonNullable<TooltipProps["position"]>;
}

function scaleSummary(t: TFunction, currentScale: MeasureScale | null): string {
  if (!currentScale) return t("workbenchBar.rulerScaleUnset", "Not set");
  if (currentScale.ratio) return `1:${currentScale.ratio}`;
  return currentScale.unit;
}

/** A small chevron beside the ruler that opens the Measure tool's scale card. */
export function RulerScaleSettingsButton({
  disabled,
  label,
  tooltipPosition,
}: RulerScaleSettingsButtonProps) {
  const { t } = useTranslation();
  const { scaleForPage } = useMeasurements();
  const currentPageIndex = useViewerCurrentPageIndex();
  const [opened, setOpened] = useState(false);
  const scale = scaleSummary(t, scaleForPage(currentPageIndex));
  // The chevron has no room for the scale, so its name carries it.
  const name = `${label}: ${scale}`;

  return (
    <Tooltip
      content={name}
      // The card opens where the tooltip sits, which would cover its last row.
      disabled={opened}
      position={tooltipPosition}
      arrow
    >
      {/* Popover.Target is the button, so its popup state is announced there. */}
      <span className="viewer-ruler-scale">
        <Popover
          opened={opened}
          onChange={setOpened}
          position={tooltipPosition}
          width="20rem"
          withArrow
          shadow="md"
          offset={8}
          withinPortal
          // The panel is a form: focus moves into it, so Escape reaches it.
          trapFocus
          returnFocus
        >
          <Popover.Target>
            <ActionIcon
              variant="tertiary"
              size="sm"
              className="viewer-ruler-scale__toggle"
              disabled={disabled}
              aria-label={name}
              onClick={() => setOpened((open) => !open)}
              data-testid="viewer-ruler-scale"
            >
              <Icon
                name={
                  tooltipPosition === "bottom" ? "chevron-down" : "chevron-up"
                }
                size={14}
              />
            </ActionIcon>
          </Popover.Target>
          <Popover.Dropdown p={0}>
            <MeasureScaleCard
              currentPageIndex={currentPageIndex}
              onClose={() => setOpened(false)}
            />
          </Popover.Dropdown>
        </Popover>
      </span>
    </Tooltip>
  );
}
