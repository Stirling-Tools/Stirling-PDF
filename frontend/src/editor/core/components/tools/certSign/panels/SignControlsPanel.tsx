import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_PARAMETERS,
  type SignParameters,
} from "@editor/hooks/tools/sign/useSignParameters";
import type { SavedSignature } from "@editor/types/signature";
import type { SignaturePreview } from "@editor/components/viewer/viewerTypes";
import { useSignatureLibrary } from "@editor/components/tools/sign/wallet/useSignatureLibrary";
import type { SignaturePlacement } from "@editor/components/tools/sign/wallet/useSignaturePlacement";
import { useLibraryActions } from "@editor/components/tools/sign/wallet/useWalletActions";
import { SignatureLibraryView } from "@editor/components/tools/sign/wallet/SignatureLibraryView";
import { SignatureWalletIntro } from "@editor/components/tools/sign/wallet/SignatureWalletIntro";
import { PlacedSignaturesList } from "@editor/components/tools/sign/wallet/PlacedSignaturesList";
import { RenameSignatureModal } from "@editor/components/tools/sign/wallet/RenameSignatureModal";
import { DeleteSignatureModal } from "@editor/components/tools/sign/wallet/DeleteSignatureModal";
import { CreateSignatureModal } from "@editor/components/tools/sign/createSignature/CreateSignatureModal";
import type { CreateTab } from "@editor/components/tools/sign/createSignature/types";
import {
  DRAFT_KEY,
  type WalletEntry,
} from "@editor/components/tools/sign/wallet/walletEntry";
import styles from "@editor/components/tools/sign/wallet/SignatureWallet.module.css";

type Dialog =
  | { kind: "create"; tab: CreateTab }
  | { kind: "rename"; signature: SavedSignature }
  | { kind: "delete"; signature: SavedSignature }
  | null;

interface SignControlsPanelProps {
  placementMode: boolean;
  onPlacementModeChange: (active: boolean) => void;
  onSignatureSelected: (config: SignParameters) => void;
  signatureConfig: SignParameters | null;
  /** The marks placed so far, in placement order. */
  previews?: SignaturePreview[];
  onShowPreview?: (preview: SignaturePreview) => void;
  onRemovePreview?: (preview: SignaturePreview) => void;
  onDeleteSelected?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  disabled?: boolean;
  /** Only choose a signature; the caller puts it on the page. */
  pickOnly?: boolean;
}

/**
 * Sign's signature picker and placed list, placing on the shared viewer's preview layer, so a
 * request is signed the same way without opening the document for editing.
 */
export default function SignControlsPanel({
  placementMode,
  onPlacementModeChange,
  onSignatureSelected,
  signatureConfig,
  previews = [],
  onShowPreview,
  onRemovePreview,
  onDeleteSelected,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  disabled = false,
  pickOnly = false,
}: SignControlsPanelProps) {
  const { t } = useTranslation();
  const library = useSignatureLibrary();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [armedKey, setArmedKey] = useState<string | null>(null);

  const arm = useCallback(
    (entry: WalletEntry) => {
      setArmedKey(entry.key);
      // Text signatures are placed as their rendered image, as in Sign.
      onSignatureSelected({
        ...DEFAULT_PARAMETERS,
        signatureType: entry.type === "canvas" ? "canvas" : "image",
        signatureData: entry.dataUrl,
      });
      onPlacementModeChange(true);
    },
    [onSignatureSelected, onPlacementModeChange],
  );
  const stop = useCallback(() => {
    setArmedKey(null);
    onPlacementModeChange(false);
  }, [onPlacementModeChange]);
  const placingKey = placementMode ? armedKey : null;
  const placement = useMemo<SignaturePlacement>(
    () => ({
      placingKey,
      arm,
      stop,
      toggle: (entry) => (placingKey === entry.key ? stop() : arm(entry)),
      rekey: setArmedKey,
    }),
    [placingKey, arm, stop],
  );
  const actions = useLibraryActions(library, placement);

  // Ready to place the starting signature on open, as Sign is; this is not a choice, so it
  // does not count as a use.
  const armedStart = useRef(false);
  const autoArmedKey = useRef<string | null>(null);
  useEffect(() => {
    if (armedStart.current || library.isLoading || disabled) return;
    armedStart.current = true;
    if (library.startEntry && !signatureConfig?.signatureData) {
      autoArmedKey.current = library.startEntry.key;
      arm(library.startEntry);
    }
  }, [
    library.isLoading,
    library.startEntry,
    signatureConfig?.signatureData,
    disabled,
    arm,
  ]);
  const { markUsed } = library;
  useEffect(() => {
    if (!placingKey || placingKey === DRAFT_KEY) return;
    if (placingKey === autoArmedKey.current) {
      autoArmedKey.current = null;
      return;
    }
    markUsed(placingKey);
  }, [placingKey, markUsed]);

  useEffect(() => {
    if (dialog) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTypingTarget =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "CANVAS" ||
        (target as { isContentEditable?: boolean })?.isContentEditable;
      if (isTypingTarget || target?.closest('[role="dialog"], [role="menu"]'))
        return;

      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "z" || key === "y") {
          event.preventDefault();
          event.stopPropagation();
          if (key === "y" || event.shiftKey) onRedo?.();
          else onUndo?.();
          return;
        }
      }
      if (event.key === "Escape") {
        stop();
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        onDeleteSelected?.();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dialog, stop, onDeleteSelected, onUndo, onRedo]);

  const closeDialog = () => setDialog(null);
  const placed = previews.map((preview) => ({
    id: preview.id,
    pageIndex: preview.pageIndex,
    imageSrc: preview.signatureData,
  }));
  const previewFor = (id: string) => previews.find((p) => p.id === id);
  const showIntro = !library.isLoading && library.isEmpty && !library.draft;

  return (
    <div
      className={`${styles.wallet} sign-controls`}
      data-testid="signature-wallet"
    >
      {library.isLoading ? (
        <p className={styles.loading}>
          {t("sign.wallet.loading", "Loading your signatures...")}
        </p>
      ) : showIntro ? (
        <SignatureWalletIntro
          showPhone={false}
          browserStorage={library.browserStorage}
          disabled={disabled}
          onCreate={(tab) => setDialog({ kind: "create", tab })}
        />
      ) : (
        <SignatureLibraryView
          library={library}
          placement={placement}
          disabled={disabled}
          onNew={() => setDialog({ kind: "create", tab: "draw" })}
          onRename={(signature) => setDialog({ kind: "rename", signature })}
          onDelete={(signature) => setDialog({ kind: "delete", signature })}
          onShare={(signature) => void actions.share(signature)}
          onSaveDraft={() => void actions.saveDraft()}
          onDiscardDraft={actions.discardDraft}
          showPlacementStatus={!pickOnly}
        />
      )}
      {!pickOnly && (!showIntro || placed.length > 0 || canUndo || canRedo) && (
        <PlacedSignaturesList
          placed={placed}
          nameFor={(entry) =>
            library.labelForImage(entry.imageSrc) ??
            t("sign.wallet.placed.fallbackName", "Signature")
          }
          history={{ canUndo, canRedo }}
          onUndo={onUndo}
          onRedo={onRedo}
          onShow={(entry) => {
            const preview = previewFor(entry.id);
            if (!preview) return;
            stop();
            onShowPreview?.(preview);
          }}
          onRemove={(entry) => {
            const preview = previewFor(entry.id);
            if (preview) onRemovePreview?.(preview);
          }}
          disabled={disabled}
          className="sign-controls__placed"
        />
      )}
      {dialog?.kind === "create" && (
        <CreateSignatureModal
          initialTab={dialog.tab}
          onClose={closeDialog}
          onCreate={async (created, choice) => {
            await actions.create(created, choice);
            closeDialog();
          }}
          limits={{
            canSave: !library.isFull,
            maxLimit: library.maxLimit,
            canShare: library.canShare,
            browserStorage: library.browserStorage,
            remainingSlots: library.maxLimit - library.count,
          }}
          showPhoneTab={false}
          existingLabels={library.labels}
        />
      )}
      {dialog?.kind === "rename" && (
        <RenameSignatureModal
          currentName={dialog.signature.label}
          onClose={closeDialog}
          onRename={(name) => library.rename(dialog.signature, name)}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteSignatureModal
          name={dialog.signature.label}
          onClose={closeDialog}
          onConfirm={() => actions.remove(dialog.signature)}
        />
      )}
    </div>
  );
}
