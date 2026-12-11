import type { ReactNode } from "react";
import { Icon, type IconName } from "@editor/ui/Icon";
import "@editor/components/tools/certSign/KeyWaitIndicator.css";

interface KeyWaitIndicatorProps {
  icon: IconName;
  /** stage: the rings picture that replaces an empty list. compact: one line in a card footer. */
  variant?: "stage" | "compact";
  title: ReactNode;
  hint?: ReactNode;
  /** Sits after the text, e.g. a retry button. */
  action?: ReactNode;
  statusId?: string;
  /** The loop stops: waiting has gone on long enough that motion only distracts. */
  resting?: boolean;
}

/**
 * Calm "waiting for your key" picture. Pure presentation: the caller decides when to show it.
 * The picture is decorative; the title and hint are the accessible content and are announced
 * when they change, never on each loop.
 */
const KeyWaitIndicator = ({
  icon,
  variant = "stage",
  title,
  hint,
  action,
  statusId,
  resting = false,
}: KeyWaitIndicatorProps) => {
  const status = (
    <div className="kw-status" role="status" id={statusId}>
      <div className="kw-title">{title}</div>
      {hint && <div className="kw-hint">{hint}</div>}
    </div>
  );

  if (variant === "compact") {
    return (
      <div
        className="kw kw-compact"
        data-state="waiting"
        data-resting={resting || undefined}
        data-testid="key-wait"
      >
        <div className="kw-scene sc-chip" aria-hidden>
          <span className="kw-halo" />
          <span className="kw-core">
            <Icon name={icon} size={16} />
          </span>
        </div>
        {status}
        {action}
      </div>
    );
  }

  return (
    <div
      className="kw"
      data-state="waiting"
      data-resting={resting || undefined}
      data-testid="key-wait"
    >
      <div className="kw-stage" aria-hidden>
        <div className="kw-scene sc-rings">
          <span className="kw-ring" />
          <span className="kw-ring" />
          <span className="kw-core">
            <Icon name={icon} size={22} />
          </span>
        </div>
      </div>
      {status}
      {action && <div className="kw-action">{action}</div>}
    </div>
  );
};

export default KeyWaitIndicator;
