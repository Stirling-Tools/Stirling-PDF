import { useState, type KeyboardEvent, type ReactNode } from "react";
import { TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import {
  identityFromCert,
  SignerAvatar,
  SignerIdentityRow,
  useDetailLine,
  type SignerIdentity,
} from "@editor/components/tools/certSign/SignerIdentity";
import { distinguishingSuffixes } from "@editor/components/tools/certSign/deviceCertificates";
import type {
  LockedToken,
  PickerEntry,
} from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import "@editor/components/tools/certSign/SignerPicker.css";

interface SignerPickerProps {
  entries: PickerEntry[];
  lockedTokens: LockedToken[];
  /** Renders the inline PIN form under a locked token's row. */
  renderUnlock: (token: LockedToken) => ReactNode;
  /** Key of the locked row whose unlock form is open. */
  openLockedKey: string | null;
  onOpenLocked: (path: string) => void;
  onChoose: (entry: PickerEntry) => void;
  onForget: (entry: PickerEntry) => void;
  onRefresh: () => void;
  refreshing: boolean;
  disabled: boolean;
  /** Under the list: "Key not listed?", or the card software in use. */
  links?: ReactNode;
  /** Pinned to the end of that row, e.g. Cancel. */
  endLink?: ReactNode;
}

const SEARCH_AFTER = 6;

/**
 * Each row's identity. Rows that share a name, detail line and expiry get a serial tag, so the
 * one the user picks is the one that signs; rendering and search both read it from here.
 */
function displayIdentities(
  entries: PickerEntry[],
  detailLine: (identity: SignerIdentity) => string,
): Map<string, SignerIdentity> {
  const groups = new Map<string, PickerEntry[]>();
  for (const entry of entries) {
    const identity = identityFromCert(entry.cert);
    const look = `${identity.name}|${detailLine(identity)}|${entry.cert.notAfter}`;
    groups.set(look, [...(groups.get(look) ?? []), entry]);
  }
  const identities = new Map<string, SignerIdentity>();
  for (const group of groups.values()) {
    const tags =
      group.length > 1
        ? distinguishingSuffixes(group.map((e) => e.cert.serialNumber))
        : [];
    group.forEach((entry, i) => {
      identities.set(entry.key, {
        ...identityFromCert(entry.cert),
        tag: tags[i] ? `#${tags[i]}` : undefined,
      });
    });
  }
  return identities;
}

const optionsIn = (container: HTMLElement) =>
  Array.from(
    container.querySelectorAll<HTMLButtonElement>(
      "button.signer-option:not(:disabled)",
    ),
  );

// Buttons, not radios: choosing closes the picker, so arrow keys move focus rather than choose.
const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const options = optionsIn(event.currentTarget);
  const index = options.findIndex((o) => o === document.activeElement);
  if (index === -1) return;
  event.preventDefault();
  const next = event.key === "ArrowDown" ? index + 1 : index - 1;
  options[Math.max(0, Math.min(options.length - 1, next))]?.focus();
};

const SignerPicker = ({
  entries,
  lockedTokens,
  renderUnlock,
  openLockedKey,
  onOpenLocked,
  onChoose,
  onForget,
  onRefresh,
  refreshing,
  disabled,
  links,
  endLink,
}: SignerPickerProps) => {
  const { t } = useTranslation();
  const detailLine = useDetailLine();
  const [query, setQuery] = useState("");

  const main = entries.filter((e) => !e.listedLast);
  const last = entries.filter((e) => e.listedLast);
  const noneUsable = entries.length > 0 && !entries.some((e) => e.usable);
  // Stays while a query filters, so a refresh that drops below the threshold cannot strand it.
  const searchable = entries.length > SEARCH_AFTER || query !== "";
  const identities = displayIdentities(entries, detailLine);
  const identityOf = (entry: PickerEntry) =>
    identities.get(entry.key) ?? identityFromCert(entry.cert);
  const needle = query.trim().toLowerCase();
  const matches = (entry: PickerEntry) => {
    if (!needle) return true;
    const identity = identityOf(entry);
    return `${identity.name} ${detailLine(identity)}`
      .toLowerCase()
      .includes(needle);
  };

  const row = (entry: PickerEntry) => {
    const identity = identityOf(entry);
    const badge =
      entry.system && entry.usable ? (
        <span className="signer-badge" data-tone="neutral">
          {t("certSign.signer.deviceCertificate", "Device certificate")}
        </span>
      ) : undefined;
    const body = (
      <SignerIdentityRow identity={identity} badge={badge} compact />
    );
    return (
      <div key={entry.key} className="signer-option-wrap">
        {entry.usable ? (
          <button
            type="button"
            className="signer-option"
            disabled={disabled}
            onClick={() => onChoose(entry)}
            data-testid="signer-option"
          >
            {body}
          </button>
        ) : (
          <div
            className="signer-option"
            data-disabled
            data-testid="signer-option"
          >
            {body}
          </div>
        )}
        {entry.remembered && (
          <ActionIcon
            variant="quiet"
            size="sm"
            className="signer-forget"
            aria-label={t("certSign.signer.forget", "Forget this ID")}
            title={t("certSign.signer.forget", "Forget this ID")}
            onClick={() => onForget(entry)}
            disabled={disabled}
          >
            <Icon name="x" size={14} />
          </ActionIcon>
        )}
      </div>
    );
  };

  const lockedRow = (token: LockedToken) => {
    const identity: SignerIdentity = {
      name: token.name,
      source: "PKCS11",
      where: token.alreadyListed
        ? t("certSign.signer.alreadyListed", "Already listed above")
        : token.empty
          ? t("certSign.signer.noneOnKey", "No IDs on this key.")
          : t("certSign.signer.lockedRow", "Locked · enter PIN to see IDs"),
    };
    const open = openLockedKey === token.key && !token.alreadyListed;
    const body = (
      <SignerIdentityRow
        identity={identity}
        compact
        avatar={<SignerAvatar identity={identity} />}
        badge={
          token.alreadyListed || token.empty ? undefined : (
            <Icon name="lock" size={14} className="signer-lock" />
          )
        }
      />
    );
    return (
      <div
        key={token.key}
        className="signer-locked"
        data-open={open || undefined}
        data-testid="signer-locked-token"
      >
        {open || token.alreadyListed || token.empty ? (
          <div className="signer-option" data-static>
            {body}
          </div>
        ) : (
          <button
            type="button"
            className="signer-option"
            onClick={() => onOpenLocked(token.key)}
            disabled={disabled}
          >
            {body}
          </button>
        )}
        {open && <div className="signer-locked-pin">{renderUnlock(token)}</div>}
      </div>
    );
  };

  return (
    <div className="signer-picker" data-testid="signer-picker">
      {searchable && (
        <TextInput
          size="xs"
          leftSection={<Icon name="search" size={14} />}
          placeholder={t("certSign.signer.search", "Search your IDs")}
          aria-label={t("certSign.signer.search", "Search your IDs")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
      )}
      <div
        className="signer-list"
        role="group"
        aria-label={t("certSign.signer.yourIds", "Your IDs")}
        onKeyDown={moveFocus}
      >
        {lockedTokens.map(lockedRow)}
        {main.filter(matches).map(row)}
        {noneUsable && (
          <p className="signer-note" role="status">
            {t(
              "certSign.signer.noneCanSign",
              "None of your IDs can still sign.",
            )}
          </p>
        )}
        {last.filter(matches).map(row)}
      </div>
      <div className="signer-list-foot">
        <span className="signer-foot-links">
          {links}
          <button
            type="button"
            className="signer-link"
            onClick={onRefresh}
            disabled={disabled || refreshing}
            aria-busy={refreshing || undefined}
          >
            {refreshing
              ? t("certSign.signer.checking", "Checking…")
              : t("certSign.signer.checkAgain", "Check again")}
          </button>
        </span>
        {endLink && <span className="signer-list-foot-end">{endLink}</span>}
      </div>
    </div>
  );
};

export default SignerPicker;
