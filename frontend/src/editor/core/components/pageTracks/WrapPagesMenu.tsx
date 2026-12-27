import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import { NumberInput } from "@editor/ui/NumberInput";
import { HoverMenu } from "@editor/components/pageTracks/HoverMenu";
import styles from "@editor/components/pageTracks/PageTracks.module.css";

/** How long a digit that could start a longer number waits for the next one. */
const TYPING_PAUSE_MS = 500;

export interface ColumnCount {
  current: number;
  /** As many as fit at the pages' natural size. */
  natural: number;
  max: number;
  /** Also turns wrapping on. */
  onChange: (columns: number) => void;
}

/**
 * The column count of the wrapped pages. Empty while they are not wrapped,
 * with the count wrapping would give as the placeholder.
 */
export function ColumnsInput({
  wrap,
  columns,
}: {
  wrap: boolean;
  columns: ColumnCount;
}) {
  const { t } = useTranslation();
  // What is typed but not applied yet; null shows the current count.
  const [draft, setDraft] = useState<number | string | null>(null);
  const timer = useRef<number | null>(null);
  const onChangeRef = useRef(columns.onChange);
  onChangeRef.current = columns.onChange;

  const apply = (value: number | string | null) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setDraft(null);
    if (typeof value === "number") onChangeRef.current(value);
  };

  const handleChange = (value: number | string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (typeof value !== "number") {
      setDraft(value);
    } else if (value * 10 > columns.max) {
      apply(value);
    } else {
      setDraft(value);
      // Left to run if the menu closes first, so the number still applies.
      timer.current = window.setTimeout(() => apply(value), TYPING_PAUSE_MS);
    }
  };

  return (
    <NumberInput
      inputSize="sm"
      aria-label={t("pageTracks.wrap.columns", "Columns")}
      value={draft ?? (wrap ? columns.current : "")}
      placeholder={String(columns.natural)}
      startValue={columns.natural}
      min={1}
      max={columns.max}
      clampBehavior="strict"
      allowDecimal={false}
      allowNegative={false}
      onChange={handleChange}
      // Selected, so a typed number replaces the count rather than adding to it.
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => apply(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter") apply(draft);
      }}
    />
  );
}

interface WrapPagesMenuProps {
  wrap: boolean;
  onToggleWrap: () => void;
  columns: ColumnCount;
  disabled: boolean;
}

/** The bar's Wrap pages button, with the column count on hover. */
export function WrapPagesMenu({
  wrap,
  onToggleWrap,
  columns,
  disabled,
}: WrapPagesMenuProps) {
  const { t } = useTranslation();
  const label = t("pageTracks.wrap.label", "Wrap pages");

  return (
    <HoverMenu
      disabled={disabled}
      trigger={() => (
        <ActionIcon
          variant={wrap ? "primary" : "quiet"}
          hover={wrap}
          className="workbench-bar-action-icon"
          aria-label={label}
          aria-pressed={wrap}
          disabled={disabled}
          onClick={onToggleWrap}
        >
          <Icon name="text-wrap" size="1.25rem" />
        </ActionIcon>
      )}
    >
      {() => (
        <div className={styles.wrapMenu}>
          <span className={styles.wrapMenuTitle}>{label}</span>
          <div className={styles.wrapMenuRow}>
            <span aria-hidden>{t("pageTracks.wrap.columns", "Columns")}</span>
            <div className={styles.wrapMenuInput}>
              <ColumnsInput wrap={wrap} columns={columns} />
            </div>
          </div>
        </div>
      )}
    </HoverMenu>
  );
}
