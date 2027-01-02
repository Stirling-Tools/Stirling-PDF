import type { ReactNode } from "react";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import type { TooltipTip } from "@editor/types/tips";

export interface ToolInfoTooltipProps {
  label: ReactNode;
  /** Defaults to the label when it is a string. */
  ariaLabel?: string;
  position?: "top" | "bottom" | "left" | "right";
  /** The heading of the header card tool steps use; without one, a plain hint. */
  title?: string;
}

/**
 * The (i) behind a tool field or control. Field hints and step guides share the
 * same disclosure panel so a tool's help reads as one affordance.
 */
export function ToolInfoTooltip({
  label,
  ariaLabel,
  position = "top",
  title,
}: ToolInfoTooltipProps) {
  const tips: TooltipTip[] | undefined = title
    ? [typeof label === "string" ? { description: label } : { body: label }]
    : undefined;
  return (
    <InfoTooltip
      label={title ? undefined : label}
      title={title}
      tips={tips}
      ariaLabel={ariaLabel}
      position={position}
      width={title ? 400 : 320}
      iconSize={14}
      sidebarTooltip={Boolean(title)}
    />
  );
}
