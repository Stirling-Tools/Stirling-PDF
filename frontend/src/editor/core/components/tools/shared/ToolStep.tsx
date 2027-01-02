import React, { createContext, useContext, useMemo } from "react";
import { Text, Stack, Flex, Divider } from "@mantine/core";
import { Icon } from "@editor/ui/Icon";
import "@editor/ui/InfoTooltip.css";
import { Tooltip } from "@editor/components/shared/Tooltip";
import type { SidebarTooltipContent } from "@editor/types/tips";
import styles from "@editor/components/tools/shared/createToolFlow.module.css";
import {
  createFilesToolStep,
  FilesToolStepProps,
} from "@editor/components/tools/shared/FilesToolStep";
import {
  createReviewToolStep,
  ReviewToolStepProps,
} from "@editor/components/tools/shared/ReviewToolStep";

interface ToolStepContextType {
  visibleStepCount: number;
  forceStepNumbers?: boolean;
}

const ToolStepContext = createContext<ToolStepContextType | null>(null);

export interface ToolStepProps {
  title: string;
  isVisible?: boolean;
  isCollapsed?: boolean;
  onCollapsedClick?: () => void;
  /** A control shown beside the chevron while the step is open. */
  headerAction?: React.ReactNode;
  children?: React.ReactNode;
  helpText?: string;
  showNumber?: boolean;
  _stepNumber?: number; // Internal prop set by ToolStepContainer
  _excludeFromCount?: boolean; // Internal prop to exclude from visible count calculation
  _noPadding?: boolean; // Internal prop to exclude from default left padding
  alwaysShowTooltip?: boolean; // Force tooltip to show even when collapsed
  tooltip?: SidebarTooltipContent;
  /** Test id for the clickable header row. */
  headerTestId?: string;
}

const renderTooltipTitle = (
  title: string,
  tooltip: ToolStepProps["tooltip"],
  isCollapsed: boolean,
  alwaysShowTooltip: boolean = false,
) => {
  if (tooltip && (!isCollapsed || alwaysShowTooltip)) {
    return (
      <Flex component="span" align="center" gap="xs">
        <Text component="span" fw={400} size="sm">
          {title}
        </Text>
        <Tooltip
          content={tooltip.content}
          tips={tooltip.tips}
          header={tooltip.header}
          sidebarTooltip={true}
          pinOnClick={true}
        >
          <span style={{ display: "inline-flex" }}>
            <Icon
              name="info"
              size="1.25rem"
              style={{ color: "var(--icon-files-color)" }}
            />
          </span>
        </Tooltip>
      </Flex>
    );
  }

  return (
    <Text component="span" fw={500} size="sm">
      {title}
    </Text>
  );
};

const ToolStep = ({
  title,
  isVisible = true,
  isCollapsed = false,
  onCollapsedClick,
  headerAction,
  children,
  helpText,
  showNumber,
  _stepNumber,
  _noPadding,
  alwaysShowTooltip = false,
  tooltip,
  headerTestId,
}: ToolStepProps) => {
  const parent = useContext(ToolStepContext);

  const shouldShowNumber = useMemo(() => {
    if (showNumber !== undefined) return showNumber;
    if (parent?.forceStepNumbers) return true;
    return parent ? parent.visibleStepCount >= 2 : false;
  }, [showNumber, parent]);

  if (!isVisible) return null;

  const stepNumber = _stepNumber;

  return (
    <div>
      <div
        style={{
          padding: "0.5rem",
          color: isCollapsed ? "var(--mantine-color-dimmed)" : "inherit",
          transition: "color 0.2s ease",
        }}
      >
        {/* Chevron icon to collapse/expand the step */}
        {onCollapsedClick ? (
          <div
            role="button"
            tabIndex={0}
            className={styles.stepHeader}
            aria-expanded={!isCollapsed}
            onClick={onCollapsedClick}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onCollapsedClick();
              }
            }}
            data-testid={headerTestId}
          >
            <Flex component="span" align="center" gap="sm">
              {shouldShowNumber && (
                <Text
                  component="span"
                  fw={500}
                  size="sm"
                  c="dimmed"
                  mr="0.5rem"
                >
                  {stepNumber}
                </Text>
              )}
              {renderTooltipTitle(
                title,
                tooltip,
                isCollapsed,
                alwaysShowTooltip,
              )}
            </Flex>
            <Flex component="span" align="center" gap="xs">
              {!isCollapsed && headerAction}
              <Icon
                name={isCollapsed ? "chevron-right" : "chevron-down"}
                size="1.2rem"
                style={{ color: "var(--mantine-color-dimmed)" }}
              />
            </Flex>
          </div>
        ) : (
          <Flex align="center" justify="space-between" mb="sm">
            <Flex component="span" align="center" gap="sm">
              {shouldShowNumber && (
                <Text
                  component="span"
                  fw={500}
                  size="sm"
                  c="dimmed"
                  mr="0.5rem"
                >
                  {stepNumber}
                </Text>
              )}
              {renderTooltipTitle(
                title,
                tooltip,
                isCollapsed,
                alwaysShowTooltip,
              )}
            </Flex>
            <Flex component="span" align="center" gap="xs">
              {!isCollapsed && headerAction}
              <Icon
                name={isCollapsed ? "chevron-right" : "chevron-down"}
                size="1.2rem"
                style={{ color: "var(--mantine-color-dimmed)", opacity: 0.5 }}
              />
            </Flex>
          </Flex>
        )}

        {!isCollapsed && (
          <Stack gap="sm" pl={_noPadding ? 0 : "sm"}>
            {helpText && (
              <Text size="sm" c="dimmed">
                {helpText}
              </Text>
            )}
            {children}
          </Stack>
        )}
      </div>
      <Divider
        style={{
          color: "var(--c-border)",
          marginLeft: "1rem",
          marginRight: "-0.5rem",
        }}
      />
    </div>
  );
};

// ToolStepFactory for creating numbered steps
export function createToolSteps() {
  let stepNumber = 1;
  const steps: React.ReactElement[] = [];

  const create = (
    title: string,
    props: Omit<ToolStepProps, "title" | "_stepNumber"> = {},
    children?: React.ReactNode,
  ): React.ReactElement => {
    const isVisible = props.isVisible !== false;
    const currentStepNumber = isVisible ? stepNumber++ : undefined;

    const step = React.createElement(
      ToolStep,
      {
        ...props,
        title,
        _stepNumber: currentStepNumber,
        key: `step-${title.toLowerCase().replace(/\s+/g, "-")}`,
      },
      children,
    );

    steps.push(step);
    return step;
  };

  const createFilesStep = (props: FilesToolStepProps): React.ReactElement => {
    return createFilesToolStep(create, props);
  };

  const createReviewStep = <TParams = unknown,>(
    props: ReviewToolStepProps<TParams>,
  ): React.ReactElement => {
    return createReviewToolStep(create, props);
  };

  const getVisibleCount = () => {
    return steps.filter((step) => {
      const stepProps = step.props as ToolStepProps;
      const isVisible = stepProps.isVisible !== false;
      const excludeFromCount = stepProps._excludeFromCount === true;
      return isVisible && !excludeFromCount;
    }).length;
  };

  return { create, createFilesStep, createReviewStep, getVisibleCount, steps };
}

// Context provider wrapper for tools using the factory
export function ToolStepProvider({
  children,
  forceStepNumbers,
}: {
  children: React.ReactNode;
  forceStepNumbers?: boolean;
}) {
  // Count visible steps from children that are ToolStep elements
  const visibleStepCount = useMemo(() => {
    let count = 0;
    React.Children.forEach(children, (child) => {
      if (React.isValidElement(child) && child.type === ToolStep) {
        const stepProps = child.props as ToolStepProps;
        const isVisible = stepProps.isVisible !== false;
        const excludeFromCount = stepProps._excludeFromCount === true;
        if (isVisible && !excludeFromCount) count++;
      }
    });
    return count;
  }, [children]);

  const contextValue = useMemo(
    () => ({
      visibleStepCount,
      forceStepNumbers,
    }),
    [visibleStepCount, forceStepNumbers],
  );

  return (
    <ToolStepContext.Provider value={contextValue}>
      {children}
    </ToolStepContext.Provider>
  );
}

export type { FilesToolStepProps } from "@editor/components/tools/shared/FilesToolStep";
export type { ReviewToolStepProps } from "@editor/components/tools/shared/ReviewToolStep";
export default ToolStep;
