import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { ToolCheckbox } from "@editor/components/tools/shared/ToolCheckbox";
import { FormField } from "@editor/ui/FormField";
import { Input } from "@editor/ui/Input";
import { Select } from "@editor/ui/Select";
import type {
  SaveChoice,
  SaveScope,
} from "@editor/components/tools/sign/createSignature/types";
import styles from "@editor/components/tools/sign/createSignature/SaveSignatureOptions.module.css";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

export interface SaveOptionsState {
  enabled: boolean;
  label: string | null;
  scope: SaveScope;
  makeDefault: boolean;
}

export interface SaveLibraryLimits {
  canSave: boolean;
  maxLimit: number;
  canShare: boolean;
  browserStorage: boolean;
  remainingSlots?: number;
}

export function toSaveChoice(
  state: SaveOptionsState,
  defaultLabel: string,
  limits: SaveLibraryLimits,
): SaveChoice | null {
  if (
    !state.enabled ||
    (!limits.canSave && !(limits.canShare && state.scope === "shared"))
  )
    return null;
  return {
    label: state.label?.trim() || defaultLabel,
    scope: limits.canShare ? state.scope : "personal",
    makeDefault: state.makeDefault,
  };
}

function libraryFullWarning(t: TFunction, maxLimit: number): string {
  return t(
    "sign.wallet.create.full",
    "Your library is full ({{max}} signatures). Delete one to save more.",
    { max: maxLimit },
  );
}

/** Stays visible rather than behind an (i): clearing this browser loses the signature. */
function browserStorageNotice(
  t: TFunction,
  limits: SaveLibraryLimits,
): string | undefined {
  if (!limits.browserStorage) return undefined;
  return t(
    "sign.wallet.create.saveBrowserHint",
    "Kept in this browser, ready for next time.",
  );
}

function saveHint(t: TFunction): string {
  return t("sign.wallet.create.saveHint", "Ready to reuse next time you sign.");
}

interface SaveSignatureOptionsProps {
  value: SaveOptionsState;
  onChange: (next: SaveOptionsState) => void;
  defaultLabel: string;
  limits: SaveLibraryLimits;
}

export function SaveSignatureOptions({
  value,
  onChange,
  defaultLabel,
  limits,
}: SaveSignatureOptionsProps) {
  const { t } = useTranslation();
  const update = (patch: Partial<SaveOptionsState>) =>
    onChange({ ...value, ...patch });
  const canSave =
    limits.canSave || (limits.canShare && value.scope === "shared");
  const saving = value.enabled && canSave;

  return (
    <div className={styles.box}>
      <ToolCheckbox
        label={t("sign.wallet.create.save", "Save to my signatures")}
        info={canSave && !limits.browserStorage ? saveHint(t) : undefined}
        description={
          canSave
            ? browserStorageNotice(t, limits)
            : libraryFullWarning(t, limits.maxLimit)
        }
        checked={saving}
        disabled={!canSave}
        onChange={(event) => update({ enabled: event.currentTarget.checked })}
        data-testid="save-signature-checkbox"
      />
      {(saving || limits.canShare) && (
        <div className={styles.fields}>
          <div className={styles.name}>
            <FormField label={t("sign.wallet.create.name", "Name")}>
              <Input
                value={value.label ?? defaultLabel}
                className={privateContentClassName}
                onChange={(event) =>
                  update({ label: event.currentTarget.value })
                }
                maxLength={60}
                disabled={!saving}
                data-testid="signature-name-input"
              />
            </FormField>
          </div>
          {limits.canShare && (
            <div className={styles.who}>
              <FormField label={t("sign.wallet.create.who", "Who can use it")}>
                <Select
                  value={value.scope}
                  onChange={(scope) =>
                    update({
                      scope: scope === "shared" ? "shared" : "personal",
                    })
                  }
                  options={[
                    {
                      value: "personal",
                      label: t("sign.wallet.create.whoMe", "Only me"),
                    },
                    {
                      value: "shared",
                      label: t("sign.wallet.create.whoEveryone", "Everyone"),
                    },
                  ]}
                />
              </FormField>
            </div>
          )}
          <ToolCheckbox
            label={t("sign.wallet.create.makeDefault", "Make default")}
            checked={value.makeDefault}
            disabled={!saving}
            onChange={(event) =>
              update({ makeDefault: event.currentTarget.checked })
            }
          />
        </div>
      )}
    </div>
  );
}
