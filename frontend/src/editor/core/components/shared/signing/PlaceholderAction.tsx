import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, type ButtonProps } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Modal } from "@editor/ui/Modal";
import { Icon, type IconName } from "@editor/ui/Icon";

interface PlaceholderActionProps {
  label: string;
  icon: IconName;
  /** What the finished feature would do, shown when the button is pressed. */
  description: ReactNode;
  /** Shows only the icon, labelled for assistive tech. */
  iconOnly?: boolean;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  fullWidth?: boolean;
}

/** A button for a planned signing feature: it explains the feature instead of doing it. */
export function PlaceholderAction({
  label,
  icon,
  description,
  iconOnly = false,
  variant = "tertiary",
  size = "sm",
  fullWidth = false,
}: PlaceholderActionProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      {iconOnly ? (
        <ActionIcon
          variant="tertiary"
          size="sm"
          aria-label={label}
          title={label}
          onClick={() => setOpen(true)}
        >
          <Icon name={icon} size={14} />
        </ActionIcon>
      ) : (
        <Button
          variant={variant}
          size={size}
          fullWidth={fullWidth}
          leftSection={<Icon name={icon} size={16} />}
          onClick={() => setOpen(true)}
        >
          {label}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        subtitle={t(
          "signWorkspace.placeholder.subtitle",
          "Planned, not built yet",
        )}
        footer={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t("close", "Close")}
          </Button>
        }
      >
        <p className="signing-detail__hint">{description}</p>
      </Modal>
    </>
  );
}
