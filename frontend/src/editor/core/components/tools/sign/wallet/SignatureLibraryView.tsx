import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SavedSignature } from "@editor/types/signature";
import { Dropdown } from "@editor/ui/Dropdown";
import { Icon } from "@editor/ui/Icon";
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
  const currentSaved = saved.find((signature) => signature.id === current?.key);

  const tagFor = (key: string): string | null => {
    if (key === DRAFT_KEY) return t("sign.wallet.unsaved", "Unsaved");
    if (library.defaultId === key) return t("sign.wallet.default", "Default");
    if (library.lastUsedId === key)
      return t("sign.wallet.lastUsed", "Last used");
    return null;
  };

  const optionsFor = (): SignatureTileAction[] => {
    if (current?.key === DRAFT_KEY) {
      return draftSignatureActions({
        t,
        isPlacing: placement.placingKey === DRAFT_KEY,
        canSave: !library.isFull,
        onPlace: () => placement.arm(current),
        onStop: placement.stop,
        onSave: onSaveDraft,
        onDiscard: onDiscardDraft,
      });
    }
    if (!currentSaved) return [];
    const entry = toWalletEntry(currentSaved);
    return savedSignatureActions(currentSaved, {
      t,
      isPlacing: placement.placingKey === currentSaved.id,
      isDefault: library.defaultId === currentSaved.id,
      isAdmin: library.isAdmin,
      canShare: library.canShare,
      onPlace: () => placement.arm(entry),
      onStop: placement.stop,
      onRename: () => onRename(currentSaved),
      onToggleDefault: () => library.toggleDefault(currentSaved),
      onShare: () => onShare(currentSaved),
      onDelete: () => onDelete(currentSaved),
    }).filter((action) => action.id !== "place" && action.id !== "stop");
  };

  const thumb = (dataUrl: string) => (
    <img
      src={dataUrl}
      alt=""
      className={`${styles.thumb} ${privateContentClassName}`}
    />
  );

  const row = (entry: WalletEntry, isDefault: boolean) => (
    <Dropdown.Item
      key={entry.key}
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
  );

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

  const options = optionsFor();
  const tag = current ? tagFor(current.key) : null;
  const shared = Boolean(
    current && library.shared.some((signature) => signature.id === current.key),
  );

  return (
    <>
      <div className={styles.card} data-testid="signature-picker">
        <Dropdown.Root>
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
        {options.length > 0 && (
          <Dropdown.Root align="end">
            <Dropdown.Trigger>
              <button
                type="button"
                className={styles.iconButton}
                disabled={disabled}
                aria-label={t(
                  "sign.wallet.menu.options",
                  "Options for {{name}}",
                  {
                    name: current?.label ?? "",
                  },
                )}
              >
                <Icon name="ellipsis-vertical" size={16} />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Menu width="13rem" autoFocus>
              {options.map((action, index) => (
                <Fragment key={action.id}>
                  {action.danger && index > 0 && <Dropdown.Divider />}
                  <Dropdown.Item
                    onSelect={action.onSelect}
                    className={action.danger ? styles.danger : undefined}
                    leading={<Icon name={action.icon} size={15} />}
                  >
                    {action.label}
                  </Dropdown.Item>
                </Fragment>
              ))}
            </Dropdown.Menu>
          </Dropdown.Root>
        )}
      </div>
      <PlacementStatus
        placing={library.entryFor(placement.placingKey)?.label ?? null}
        onStop={placement.stop}
        onPlace={
          current && !disabled ? () => placement.arm(current) : undefined
        }
      />
    </>
  );
}
