import { useEffect } from "react";
import { Group, Popover, Tooltip } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";
import { AnnotationStyleControls } from "@editor/tools/annotate/AnnotationStyleControls";
import { TOOL_CONTROLS } from "@editor/tools/annotate/annotationToolControls";
import type { AnnotationStyle } from "@editor/tools/annotate/rememberedAnnotationStyle";
import type { StyleFlyout } from "@editor/tools/annotate/useStyleFlyout";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon, type IconName } from "@editor/ui/Icon";

export interface AnnotationTool {
  id: AnnotationToolId;
  label: string;
  icon: IconName;
}

interface AnnotationToolRowProps {
  tools: AnnotationTool[];
  activeTool: AnnotationToolId;
  disabled: boolean;
  /** Shared by every row, so only one tool's style is open at a time. */
  flyout: StyleFlyout;
  style: AnnotationStyle;
  onActivate: (tool: AnnotationToolId) => void;
  onStyleChange: (patch: Partial<AnnotationStyle>) => void;
}

/**
 * A row of tool buttons. The tool in use shows its style in a flyout under the
 * row: when a mouse click picks it, on later hovers or clicks, or with ArrowDown.
 */
export function AnnotationToolRow({
  tools,
  activeTool,
  disabled,
  flyout,
  style,
  onActivate,
  onStyleChange,
}: AnnotationToolRowProps) {
  const { t } = useTranslation();
  const openTool = disabled
    ? undefined
    : tools.find((tool) => tool.id === flyout.openTool);

  const openToolId = openTool?.id;
  const { close, closeAndReturnFocus, flyoutRef } = flyout;

  useEffect(() => {
    if (!openToolId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // A hovered flyout can stay open under a menu or modal opened from the keyboard.
      const focusedOverlay = document.activeElement?.closest(
        "[role='dialog'], [role='menu']",
      );
      if (focusedOverlay && focusedOverlay !== flyoutRef.current) return;
      // Only the flyout closes: the viewer also cancels a drawing on Escape.
      event.stopPropagation();
      closeAndReturnFocus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [openToolId, closeAndReturnFocus, flyoutRef]);

  const handleClick = (tool: AnnotationToolId) => {
    const inUse = tool === activeTool;
    const hasStyle = tool in TOOL_CONTROLS;
    if (!inUse || !hasStyle) onActivate(tool);
    if (hasStyle && (inUse || flyout.isHovering(tool))) flyout.open(tool);
    else close();
  };

  const renderButton = (tool: AnnotationTool) => {
    const hasStyle = tool.id in TOOL_CONTROLS;
    const inUse = tool.id === activeTool;
    const button = (
      <ActionIcon
        ref={flyout.buttonRef(tool.id)}
        variant={inUse && !disabled ? "primary" : "tertiary"}
        onClick={() => handleClick(tool.id)}
        disabled={disabled}
        aria-label={tool.label}
        {...(hasStyle && {
          "aria-haspopup": "dialog" as const,
          "aria-expanded": openTool?.id === tool.id,
          ...flyout.buttonHover(tool.id),
          onKeyDown: (event: React.KeyboardEvent) => {
            if (event.key !== "ArrowDown") return;
            event.preventDefault();
            if (!inUse) onActivate(tool.id);
            flyout.open(tool.id, true);
          },
        })}
      >
        <Icon name={tool.icon} size="1.25rem" />
      </ActionIcon>
    );
    return (
      <Tooltip
        key={tool.id}
        label={tool.label}
        withArrow
        // The flyout carries the tool's name.
        disabled={hasStyle && inUse}
      >
        {button}
      </Tooltip>
    );
  };

  return (
    <Popover
      opened={!!openTool}
      // Every row hears clicks outside itself, including ones inside another row's flyout.
      onDismiss={() => {
        if (openTool) close();
      }}
      closeOnEscape={false}
      transitionProps={{ duration: 100, exitDuration: 0 }}
      position="bottom"
      offset={4}
      width="17rem"
      shadow="md"
      radius="md"
      withinPortal
      withRoles={false}
      trapFocus={flyout.fromKeyboard}
    >
      <Popover.Target>
        <Group gap="xs">{tools.map(renderButton)}</Group>
      </Popover.Target>
      <Popover.Dropdown
        ref={flyoutRef}
        role="dialog"
        aria-label={
          openTool &&
          t("annotation.toolStyle", "{{tool}} style", { tool: openTool.label })
        }
        {...flyout.flyoutHover}
      >
        {openTool && (
          <AnnotationStyleControls
            key={openTool.id}
            tool={openTool.id}
            toolLabel={openTool.label}
            style={style}
            onStyleChange={onStyleChange}
          />
        )}
      </Popover.Dropdown>
    </Popover>
  );
}
