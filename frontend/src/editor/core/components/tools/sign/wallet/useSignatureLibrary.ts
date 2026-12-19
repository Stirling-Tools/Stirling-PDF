import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { alert } from "@editor/components/toast";
import { useSavedSignatures } from "@editor/hooks/tools/sign/useSavedSignatures";
import { useDefaultSignature } from "@editor/hooks/tools/sign/useDefaultSignature";
import { useLastUsedSignature } from "@editor/hooks/tools/sign/useLastUsedSignature";
import { uniqueName } from "@editor/utils/uniqueName";
import type { SavedSignature } from "@editor/types/signature";
import type {
  CreatedSignature,
  SaveChoice,
} from "@editor/components/tools/sign/createSignature/types";
import {
  DRAFT_KEY,
  createdToPayload,
  savedToPayload,
  toWalletEntry,
  type WalletEntry,
} from "@editor/components/tools/sign/wallet/walletEntry";

function ownFirstDefault(
  signatures: SavedSignature[],
  defaultId: string | null,
) {
  const own = signatures.filter((sig) => sig.scope !== "shared");
  return [...own].sort(
    (a, b) => Number(b.id === defaultId) - Number(a.id === defaultId),
  );
}

export function useSignatureLibrary() {
  const { t } = useTranslation();
  const {
    savedSignatures,
    ownCount,
    isLoading,
    isAtCapacity,
    maxLimit,
    storageType,
    isAdmin,
    addSignature,
    removeSignature,
    updateSignatureLabel,
  } = useSavedSignatures();
  const { defaultId, setDefaultId } = useDefaultSignature();
  const { lastUsedId, markUsed } = useLastUsedSignature();
  const [draft, setDraft] = useState<WalletEntry | null>(null);

  const labels = useMemo(
    () => savedSignatures.map((sig) => sig.label),
    [savedSignatures],
  );
  const mine = useMemo(
    () => ownFirstDefault(savedSignatures, defaultId),
    [savedSignatures, defaultId],
  );
  const shared = useMemo(
    () => savedSignatures.filter((sig) => sig.scope === "shared"),
    [savedSignatures],
  );

  async function save(
    created: CreatedSignature,
    choice: SaveChoice,
  ): Promise<WalletEntry | null> {
    const insufficientSpace =
      created.initials && choice.scope !== "shared" && maxLimit - ownCount < 2;
    if (insufficientSpace) {
      alert({
        alertType: "error",
        title: t(
          "sign.wallet.type.initialsLimit",
          "Saving initials needs two free signature slots.",
        ),
      });
      return null;
    }
    const result = await addSignature(
      createdToPayload(created),
      choice.label,
      choice.scope,
    );
    if (!result.success) {
      alert({
        alertType: "error",
        title: t(
          "sign.wallet.toast.saveFailed",
          "Could not save the signature",
        ),
        body: t(
          "sign.wallet.toast.saveFailedBody",
          "It is still ready to place on this document.",
        ),
      });
      return null;
    }
    if (created.initials) {
      const initialsResult = await addSignature(
        { type: "text", ...created.initials },
        uniqueName(t("sign.wallet.defaultName.initials", "Initials"), [
          ...labels,
          choice.label,
        ]),
        choice.scope,
      );
      if (!initialsResult.success) {
        const rolledBack = await removeSignature(result.signature.id);
        alert({
          alertType: "error",
          title: t(
            "sign.wallet.toast.initialsFailed",
            "Could not save your initials",
          ),
          body: rolledBack
            ? t(
                "sign.wallet.toast.saveFailedBody",
                "It is still ready to place on this document.",
              )
            : t(
                "sign.wallet.toast.initialsPartial",
                "Your signature was saved, but your initials were not. Try saving your initials separately.",
              ),
        });
        return rolledBack ? null : toWalletEntry(result.signature);
      }
    }
    if (choice.makeDefault) setDefaultId(result.signature.id);
    return toWalletEntry(result.signature);
  }

  function keepUnsaved(created: CreatedSignature, label: string): WalletEntry {
    const entry = {
      key: DRAFT_KEY,
      label,
      dataUrl: created.dataUrl,
      type: created.type,
      created,
    };
    setDraft(entry);
    return entry;
  }

  async function saveDraft(): Promise<WalletEntry | null> {
    if (!draft?.created) return null;
    const entry = await save(draft.created, {
      label: uniqueName(draft.label, labels),
      scope: "personal",
      makeDefault: false,
    });
    if (entry) setDraft(null);
    return entry;
  }

  async function shareWithEveryone(
    signature: SavedSignature,
  ): Promise<WalletEntry | null> {
    const result = await addSignature(
      savedToPayload(signature),
      signature.label,
      "shared",
    );
    const failShare = () => {
      alert({
        alertType: "error",
        title: t(
          "sign.wallet.toast.shareFailed",
          "Could not share the signature",
        ),
      });
      return null;
    };
    if (!result.success) return failShare();
    if (!(await removeSignature(signature.id))) {
      // Roll back so the user is not left with two copies.
      await removeSignature(result.signature.id);
      return failShare();
    }
    if (defaultId === signature.id) setDefaultId(result.signature.id);
    alert({
      alertType: "success",
      title: t("sign.wallet.toast.shared", "Shared with everyone"),
    });
    return toWalletEntry(result.signature);
  }

  async function remove(signature: SavedSignature) {
    const removed = await removeSignature(signature.id);
    if (removed) {
      if (defaultId === signature.id) setDefaultId(null);
    } else {
      alert({
        alertType: "error",
        title: t(
          "sign.wallet.toast.deleteFailed",
          "Could not delete the signature",
        ),
      });
    }
    return removed;
  }

  async function rename(signature: SavedSignature, label: string) {
    const next = label.trim();
    if (next && next !== signature.label) {
      const renamed = await updateSignatureLabel(signature.id, next);
      if (!renamed)
        alert({
          alertType: "error",
          title: t(
            "sign.wallet.toast.renameFailed",
            "Could not rename the signature",
          ),
        });
      return renamed;
    }
    return true;
  }

  function toggleDefault(signature: SavedSignature) {
    setDefaultId(defaultId === signature.id ? null : signature.id);
  }

  function labelForImage(imageSrc: string | undefined): string | null {
    if (!imageSrc) return null;
    if (draft?.dataUrl === imageSrc) return draft.label;
    return (
      savedSignatures.find((sig) => sig.dataUrl === imageSrc)?.label ?? null
    );
  }

  function entryFor(key: string | null): WalletEntry | null {
    if (!key) return null;
    if (draft?.key === key) return draft;
    const signature = savedSignatures.find((sig) => sig.id === key);
    return signature ? toWalletEntry(signature) : null;
  }

  const defaultSignature = savedSignatures.find((sig) => sig.id === defaultId);
  const lastUsedSignature = savedSignatures.find(
    (sig) => sig.id === lastUsedId,
  );
  // The default wins; otherwise the user carries on with what they last signed with.
  const startSignature = defaultSignature ?? lastUsedSignature;

  return {
    isLoading,
    isEmpty: !isLoading && savedSignatures.length === 0 && !draft,
    mine,
    shared,
    draft,
    defaultId,
    defaultEntry: defaultSignature ? toWalletEntry(defaultSignature) : null,
    lastUsedId: lastUsedSignature?.id ?? null,
    startEntry: startSignature ? toWalletEntry(startSignature) : null,
    markUsed,
    labels,
    count: ownCount,
    maxLimit,
    isFull: isAtCapacity,
    isAdmin,
    canShare: storageType === "backend" && isAdmin,
    browserStorage: storageType === "localStorage",
    save,
    keepUnsaved,
    saveDraft,
    discardDraft: () => setDraft(null),
    shareWithEveryone,
    remove,
    rename,
    toggleDefault,
    entryFor,
    labelForImage,
  };
}

export type SignatureLibrary = ReturnType<typeof useSignatureLibrary>;
