import { forwardRef, useId } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox, type CheckboxProps } from "@editor/ui/Checkbox";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";

/**
 * The Checkbox for tool panels: its `info` (i) opens the app tooltip, like every
 * other (i) in a tool, where the ui Checkbox's own uses Mantine's. The ui
 * Checkbox cannot do this itself because the app tooltip needs editor providers
 * the portal does not mount.
 */
export const ToolCheckbox = forwardRef<HTMLInputElement, CheckboxProps>(
  function ToolCheckbox(
    { info, label, className, "aria-describedby": describedBy, ...rest },
    ref,
  ) {
    const { t } = useTranslation();
    const infoId = useId();
    if (!info) {
      return (
        <Checkbox
          ref={ref}
          label={label}
          className={className}
          aria-describedby={describedBy}
          {...rest}
        />
      );
    }
    return (
      <span
        className={["sui-check-field", className ?? ""]
          .filter(Boolean)
          .join(" ")}
      >
        <Checkbox
          ref={ref}
          label={label}
          aria-describedby={[describedBy, infoId].filter(Boolean).join(" ")}
          {...rest}
        />
        <span id={infoId} hidden>
          {info}
        </span>
        <ToolInfoTooltip
          label={info}
          ariaLabel={
            typeof label === "string"
              ? t("common.aboutField", "About {{field}}", { field: label })
              : t("common.moreInformation", "More information")
          }
        />
      </span>
    );
  },
);
