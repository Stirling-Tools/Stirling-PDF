import { useEffect, useRef } from "react";
import { PasswordInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";

interface PinFormProps {
  /** Visible label, e.g. "PIN for YubiKey 5 NFC". */
  label: string;
  value: string;
  onChange: (pin: string) => void;
  onSubmit: () => void;
  submitting: boolean;
  error?: string;
  /** True once: focus the field, then call onFocused so a remount does not steal focus again. */
  focusRequested?: boolean;
  onFocused?: () => void;
  disabled?: boolean;
}

/** PIN field with its own submit; Enter submits. The PIN lives only in the caller's state. */
const PinForm = ({
  label,
  value,
  onChange,
  onSubmit,
  submitting,
  error,
  focusRequested = false,
  onFocused,
  disabled = false,
}: PinFormProps) => {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusRequested || disabled) return;
    input.current?.focus();
    onFocused?.();
  }, [focusRequested, disabled, onFocused]);

  return (
    <form
      className="signer-pin"
      onSubmit={(e) => {
        e.preventDefault();
        if (value) onSubmit();
      }}
    >
      <div className="signer-pin-row">
        <PasswordInput
          ref={input}
          className="signer-pin-input"
          size="sm"
          label={label}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          error={error}
          aria-invalid={Boolean(error) || undefined}
          // Read-only rather than disabled while checking, so focus stays for a retry.
          readOnly={submitting}
          disabled={disabled}
          data-testid="signer-pin"
        />
        <ActionIcon
          type="submit"
          variant={value ? "primary" : "secondary"}
          size="md"
          className="signer-pin-submit"
          aria-label={t("certSign.signer.unlock", "Unlock")}
          title={t("certSign.signer.unlock", "Unlock")}
          loading={submitting}
          disabled={disabled}
          data-testid="signer-unlock"
        >
          <Icon name="arrow-right" size={16} />
        </ActionIcon>
      </div>
    </form>
  );
};

export default PinForm;
