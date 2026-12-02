import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { Icon } from "@editor/ui/Icon";
import "@editor/ui/InfoTooltip.css";

export interface ToolInfoTooltipProps {
  label: ReactNode;
  /** Defaults to the label when it is a string. */
  ariaLabel?: string;
  position?: "top" | "bottom" | "left" | "right";
  /** The heading of the header card tool steps use; without one, a plain tooltip. */
  title?: string;
}

/**
 * The (i) behind a tool field or control. Tool panels use the app Tooltip rather
 * than Mantine's so every tooltip in a tool reads the same as the step tooltips.
 * With a `title` it opens the steps' header card beside the tool panel instead.
 */
export function ToolInfoTooltip({
  label,
  ariaLabel,
  position = "top",
  title,
}: ToolInfoTooltipProps) {
  const { t } = useTranslation();
  const tooltipProps = title
    ? {
        sidebarTooltip: true,
        pinOnClick: true,
        header: { title },
        tips: [
          typeof label === "string" ? { description: label } : { body: label },
        ],
      }
    : { content: label, position, maxWidth: 260, arrow: true };
  return (
    <Tooltip {...tooltipProps}>
      <button
        type="button"
        className="sui-info"
        aria-label={
          ariaLabel ??
          (typeof label === "string"
            ? label
            : t("common.moreInformation", "More information"))
        }
      >
        <Icon name="info" size={14} strokeWidth={2} />
      </button>
    </Tooltip>
  );
}
