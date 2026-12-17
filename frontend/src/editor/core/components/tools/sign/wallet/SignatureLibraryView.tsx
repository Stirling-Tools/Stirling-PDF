import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SavedSignature } from "@editor/types/signature";
import { Dropdown } from "@editor/ui/Dropdown";
import { Icon } from "@editor/ui/Icon";
import { Tooltip } from "@editor/ui/Tooltip";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { PlacementStatus } from "@editor/components/tools/sign/wallet/PlacementStatus";
import type { SignatureTileAction } from "@editor/components/tools/sign/wallet/SignatureTile";
import {
  draftSignatureActions,
  savedSignatureActions,
} from "@editor/components/tools/sign/wallet/signatureTileActions";
import type { SignatureLibrary } from "@editor/components/tools/sign/wallet/useSignatureLibrary";
import type { SignaturePlacement } from "@editor/components/tools/sign/wallet/useSignaturePlacement";
import {
  DRAFT_KEY,
  toWalletEntry,
  type WalletEntry,
} from "@editor/components/tools/sign/wallet/walletEntry";
import styles from "@editor/components/tools/sign/wallet/SignatureLibraryView.module.css";

interface SignatureLibraryViewProps {
  library: SignatureLibrary;
  placement: SignaturePlacement;
  disabled: boolean;
  onNew: () => void;
  onRename: (signature: SavedSignature) => void;
  onDelete: (signature: SavedSignature) => void;
  onShare: (signature: SavedSignature) => void;
  onSaveDraft: () => void;
  onDiscardDraft: () => void;
  /** Whether to show the status line for placing on the page. */
  showPlacementStatus?: boolean;
}

/** The signature in hand on a card; the card opens a list to switch to another. */
export function SignatureLibraryView({
  library,
  placement,
  disabled,
  onNew,
  onRename,
  onDelete,
  onShare,
  onSaveDraft,
  onDiscardDraft,
  showPlacementStatus = true,
}: SignatureLibraryViewProps) {
  const { t } = useTranslation();
  const { draft } = library;

  // The card keeps showing the last signature placed after placing stops.
  const [shownKey, setShownKey] = useState<string | null>(null);
  useEffect(() => {
    if (placement.placingKey) setShownKey(placement.placingKey);
  }, [placement.placingKey]);
  const saved = [...library.mine, ...library.shared];
  const current: WalletEntry | null =
    library.entryFor(shownKey) ??
    library.startEntry ??
    draft ??
    (saved[0] ? toWalletEntry(saved[0]) : null);

  const tagFor = (key: string): string | null => {
    if (key === DRAFT_KEY) return t("sign.wallet.unsaved", "Unsaved");
    if (library.defaultId === key) return t("sign.wallet.default", "Default");
    if (library.lastUsedId === key)
      return t("sign.wallet.lastUsed", "Last used");
    return null;
  };

  const actionsFor = (entry: WalletEntry): SignatureTileAction[] => {
    if (entry.key === DRAFT_KEY) {
      return draftSignatureActions({
        t,
        isPlacing: false,
        canSave: !library.isFull,
        onPlace: () => placement.arm(entry),
        onStop: placement.stop,
        onSave: onSaveDraft,
        onDiscard: onDiscardDraft,
      }).filter((action) => action.id !== "place");
    }
    const signature = saved.find((candidate) => candidate.id === entry.key);
    if (!signature) return [];
    // Picking the row places it, so the list only offers the other actions.
    return savedSignatureActions(signature, {
      t,
      isPlacing: false,
      isDefault: library.defaultId === signature.id,
      isAdmin: library.isAdmin,
      canShare: library.canShare,
      onPlace: () => placement.arm(entry),
      onStop: placement.stop,
      onRename: () => onRename(signature),
      onToggleDefault: () => library.toggleDefault(signature),
      onShare: () => onShare(signature),
      onDelete: () => onDelete(signature),
    }).filter((action) => action.id !== "place");
  };

  // The row whose options are open beneath it.
  const [optionsKey, setOptionsKey] = useState<string | null>(null);

  const thumb = (dataUrl: string) => (
    <img
      src={dataUrl}
      alt=""
      className={`${styles.thumb} ${privateContentClassName}`}
    />
  );

  // A full-size look at a signature the small thumbnails can't give.
  const enlarged = (dataUrl: string) => (
    <img
      src={dataUrl}
      alt=""
      className={`${styles.enlarged} ${privateContentClassName}`}
    />
  );

  const row = (entry: WalletEntry, isDefault: boolean) => {
    const actions = actionsFor(entry);
    const open = optionsKey === entry.key;
    return (
      <Fragment key={entry.key}>
        <div className={styles.row}>
          <Tooltip
            content={enlarged(entry.dataUrl)}
            placement="left"
            className={styles.rowMain}
          >
            <Dropdown.Item
              className={styles.rowItem}
              active={entry.key === current?.key}
              onSelect={() => placement.arm(entry)}
              leading={thumb(entry.dataUrl)}
              trailing={
                isDefault ? (
                  <Icon
                    name="star"
                    size={12}
                    aria-label={t("sign.wallet.default", "Default")}
                  />
                ) : undefined
              }
            >
              {entry.label}
            </Dropdown.Item>
          </Tooltip>
          {actions.length > 0 && (
            <button
              type="button"
              className={styles.rowOptions}
              aria-expanded={open}
              aria-label={t(
                "sign.wallet.menu.options",
                "Options for {{name}}",
                {
                  name: entry.label,
                },
              )}
              onClick={() => setOptionsKey(open ? null : entry.key)}
            >
              <Icon name="ellipsis-vertical" size={14} />
            </button>
          )}
        </div>
        {open && (
          <div className={styles.rowActions}>
            {actions.map((action) => (
              <Dropdown.Item
                key={action.id}
                onSelect={action.onSelect}
                className={action.danger ? styles.danger : undefined}
                leading={<Icon name={action.icon} size={15} />}
              >
                {action.label}
              </Dropdown.Item>
            ))}
          </div>
        )}
      </Fragment>
    );
  };

  const sections = [
    {
      key: "mine",
      title: t("sign.wallet.yours", "Your signatures"),
      entries: [...(draft ? [draft] : []), ...library.mine.map(toWalletEntry)],
    },
    {
      key: "shared",
      title: t("sign.wallet.shared", "Shared"),
      entries: library.shared.map(toWalletEntry),
    },
  ].filter((section) => section.entries.length > 0);

  const tag = current ? tagFor(current.key) : null;
  const shared = Boolean(
    current && library.shared.some((signature) => signature.id === current.key),
  );

  return (
    <>
      <div className={styles.card} data-testid="signature-picker">
        <Dropdown.Root
          onOpenChange={(isOpen) => {
            if (!isOpen) setOptionsKey(null);
          }}
        >
          <Tooltip
            content={current ? enlarged(current.dataUrl) : null}
            placement="left"
            className={styles.pickerTip}
          >
            <Dropdown.Trigger>
              <button
                type="button"
                className={styles.picker}
                disabled={disabled}
                aria-label={t(
                  "sign.wallet.change",
                  "Change signature, current: {{name}}",
                  { name: current?.label ?? "" },
                )}
              >
                <span className={styles.preview}>
                  {current && (
                    <img
                      src={current.dataUrl}
                      alt=""
                      className={`${styles.image} ${privateContentClassName}`}
                    />
                  )}
                </span>
                <span className={styles.meta}>
                  <span className={styles.label}>{current?.label}</span>
                  {(tag || shared) && (
                    <span className={styles.tag}>
                      {[tag, shared && t("sign.wallet.shared", "Shared")]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </span>
                <Icon name="chevron-down" size={16} />
              </button>
            </Dropdown.Trigger>
          </Tooltip>
          <Dropdown.Menu
            placement="side"
            width="18rem"
            className={styles.menu}
            ariaLabel={t("sign.wallet.yours", "Your signatures")}
          >
            {sections.map((section) => (
              <Fragment key={section.key}>
                {sections.length > 1 && (
                  <div className={styles.heading}>{section.title}</div>
                )}
                {section.entries.map((entry) =>
                  row(entry, library.defaultId === entry.key),
                )}
              </Fragment>
            ))}
            <Dropdown.Divider />
            <Dropdown.Item
              onSelect={onNew}
              leading={<Icon name="plus" size={14} />}
            >
              {t("sign.wallet.newEllipsis", "New signature…")}
            </Dropdown.Item>
            <div className={styles.count}>
              {t("sign.wallet.count", "{{count}} of {{max}}", {
                count: library.count,
                max: library.maxLimit,
              })}
            </div>
          </Dropdown.Menu>
        </Dropdown.Root>
        <button
          type="button"
          className={styles.iconButton}
          disabled={disabled}
          onClick={onNew}
          aria-label={t("sign.wallet.new", "New signature")}
          title={t("sign.wallet.new", "New signature")}
          data-testid="new-signature-button"
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
      {showPlacementStatus && (
        <PlacementStatus
          placing={library.entryFor(placement.placingKey)?.label ?? null}
          onStop={placement.stop}
          onPlace={
            current && !disabled ? () => placement.arm(current) : undefined
          }
        />
      )}
    </>
  );
}
