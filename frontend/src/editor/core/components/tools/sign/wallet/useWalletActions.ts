import { useTranslation } from "react-i18next";
import {
  useSignature,
  type PlacedSignature,
} from "@editor/contexts/SignatureContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import type { SavedSignature } from "@editor/types/signature";
import { SELECT_AFTER_SCROLL_DELAY } from "@editor/constants/signConstants";
import { uniqueName } from "@editor/utils/uniqueName";
import { defaultSignatureName } from "@editor/components/tools/sign/createSignature/createTabs";
import type {
  CreatedSignature,
  SaveChoice,
} from "@editor/components/tools/sign/createSignature/types";
import type { SignatureLibrary } from "@editor/components/tools/sign/wallet/useSignatureLibrary";
import type { SignaturePlacement } from "@editor/components/tools/sign/wallet/useSignaturePlacement";
import { DRAFT_KEY } from "@editor/components/tools/sign/wallet/walletEntry";

/** Changes to the signature library, kept in step with the signature being placed. */
export function useLibraryActions(
  library: SignatureLibrary,
  placement: SignaturePlacement,
) {
  const { t } = useTranslation();

  async function create(created: CreatedSignature, choice: SaveChoice | null) {
    const saved = choice ? await library.save(created, choice) : null;
    const label =
      choice?.label ??
      uniqueName(defaultSignatureName(t, created.source), library.labels);
    placement.arm(saved ?? library.keepUnsaved(created, label));
  }

  async function saveDraft() {
    const saved = await library.saveDraft();
    if (saved && placement.placingKey === DRAFT_KEY) placement.rekey(saved.key);
  }

  function discardDraft() {
    if (placement.placingKey === DRAFT_KEY) placement.stop();
    library.discardDraft();
  }

  async function share(signature: SavedSignature) {
    const shared = await library.shareWithEveryone(signature);
    if (shared && placement.placingKey === signature.id)
      placement.rekey(shared.key);
  }

  async function remove(signature: SavedSignature) {
    const removed = await library.remove(signature);
    if (removed && placement.placingKey === signature.id) placement.stop();
    return removed;
  }

  return { create, saveDraft, discardDraft, share, remove };
}

export function useWalletActions(
  library: SignatureLibrary,
  placement: SignaturePlacement,
) {
  const { signatureApiRef } = useSignature();
  const { scrollActions } = useViewer();
  const libraryActions = useLibraryActions(library, placement);

  function showPlaced(entry: PlacedSignature) {
    placement.stop();
    scrollActions.scrollToPage(entry.pageIndex + 1);
    window.setTimeout(
      () =>
        signatureApiRef.current?.selectAnnotation(entry.id, entry.pageIndex),
      SELECT_AFTER_SCROLL_DELAY,
    );
  }

  function removePlaced(entry: PlacedSignature) {
    signatureApiRef.current?.deleteAnnotation(entry.id, entry.pageIndex);
  }

  return { ...libraryActions, showPlaced, removePlaced };
}
