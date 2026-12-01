import type { ReactNode } from "react";
import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import styles from "@editor/tools/formFill/FormFill.module.css";

interface FormPageHeaderProps {
  pageIdx: number;
  fieldCount: number;
  first: boolean;
  /** Collapsing is offered only when both are given. */
  collapsed?: boolean;
  onToggle?: () => void;
  /** Actions drawn after the count. */
  children?: ReactNode;
  testId?: string;
}

/** Heading over one page's fields, shared by the fill and modify lists. */
export function FormPageHeader({
  pageIdx,
  fieldCount,
  first,
  collapsed,
  onToggle,
  children,
  testId,
}: FormPageHeaderProps) {
  const { t } = useTranslation();
  const collapsible = onToggle !== undefined && collapsed !== undefined;
  return (
    <div
      className={styles.pageDivider}
      style={{
        ...(first ? { marginTop: 0 } : {}),
        ...(collapsible ? { cursor: "pointer" } : {}),
      }}
      onClick={onToggle}
      data-testid={testId}
    >
      {collapsible && (
        <Icon
          name="chevron-down"
          size={16}
          style={{
            transform: collapsed ? "rotate(-90deg)" : undefined,
            transition: "transform 120ms",
          }}
        />
      )}
      <Text className={styles.pageDividerLabel}>
        {t("formFill.pageLabel", "Page {{page}}", { page: pageIdx + 1 })}
      </Text>
      <Text size="xs" c="dimmed">
        {t("formFill.fieldCount", {
          count: fieldCount,
          defaultValue: "{{count}} fields",
        })}
      </Text>
      {children}
    </div>
  );
}
