import type { ReactNode } from "react";
import { Text } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import styles from "@editor/tools/formFill/FormFill.module.css";

interface FormActionFooterProps {
  label: string;
  onSave: () => void;
  saving: boolean;
  disabled: boolean;
  error: string | null;
  testId?: string;
  /** Icon buttons drawn beside Save. */
  children?: ReactNode;
}

/** Save row shared by every Form Editor mode, pinned the way tool flows pin their run button. */
export function FormActionFooter({
  label,
  onSave,
  saving,
  disabled,
  error,
  testId,
  children,
}: FormActionFooterProps) {
  return (
    <div className={styles.footer}>
      <div className={styles.footerActions}>
        <Button
          size="md"
          fontSize="sm"
          fullWidth
          onClick={onSave}
          loading={saving}
          disabled={disabled}
          data-testid={testId}
        >
          {label}
        </Button>
        {children}
      </div>
      {error && (
        <Text role="alert" size="sm" c="var(--c-danger)">
          {error}
        </Text>
      )}
    </div>
  );
}
