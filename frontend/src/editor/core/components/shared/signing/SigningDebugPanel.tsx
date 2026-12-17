import { useState, type ReactNode } from "react";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import "@editor/components/shared/signing/SigningDebugPanel.css";

interface SigningDebugPanelProps {
  title: string;
  /** Whether the switches, rather than the real request, are being shown. */
  overridden: boolean;
  onReset: () => void;
  children: ReactNode;
}

/** Development and Storybook builds, including hosted ones, show the state switchers. */
export const showSigningDebug = (): boolean =>
  import.meta.env.DEV ||
  (typeof window !== "undefined" && "__STORYBOOK_PREVIEW__" in window);

/** A development-only floating panel of switches that stands in for the real request's state. */
export function SigningDebugPanel({
  title,
  overridden,
  onReset,
  children,
}: SigningDebugPanelProps) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        className="signing-debug__toggle"
        data-overridden={overridden || undefined}
        onClick={() => setOpen(true)}
      >
        <Icon name="bug" size={16} />
        {title}
      </button>
    );
  }

  return (
    <section className="signing-debug" aria-label={title}>
      <header className="signing-debug__header">
        <Icon name="bug" size={16} />
        <h2>{title}</h2>
        <button
          type="button"
          className="signing-debug__close"
          aria-label="Close"
          onClick={() => setOpen(false)}
        >
          <Icon name="x" size={16} />
        </button>
      </header>
      <p className="signing-debug__note">
        {overridden
          ? "Showing these switches, not real data."
          : "Showing real data. Change anything to override it."}
      </p>
      {children}
      <Button
        variant="tertiary"
        size="sm"
        disabled={!overridden}
        onClick={onReset}
      >
        Back to real data
      </Button>
    </section>
  );
}

export function DebugRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="signing-debug__row">
      <span>{label}</span>
      {children}
    </div>
  );
}
