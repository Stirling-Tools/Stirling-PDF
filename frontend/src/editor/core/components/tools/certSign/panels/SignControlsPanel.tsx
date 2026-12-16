import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Group } from "@mantine/core";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Button } from "@editor/ui/Button";
import { Tooltip } from "@editor/ui/Tooltip";
import { StatusBadge } from "@editor/ui/StatusBadge";
import "@editor/components/shared/signing/signingDetail.css";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import {
  DEFAULT_PARAMETERS,
  type SignParameters,
} from "@editor/hooks/tools/sign/useSignParameters";
import type { SavedSignature } from "@editor/types/signature";
import { useSignatureLibrary } from "@editor/components/tools/sign/wallet/useSignatureLibrary";
import { CreateSignatureModal } from "@editor/components/tools/sign/createSignature/CreateSignatureModal";
import type { CreatedSignature } from "@editor/components/tools/sign/createSignature/types";
import { defaultSignatureName } from "@editor/components/tools/sign/createSignature/createTabs";
import { PlacementStatus } from "@editor/components/tools/sign/wallet/PlacementStatus";
import { DRAFT_KEY } from "@editor/components/tools/sign/wallet/walletEntry";
import {
  SignatureChoices,
  type SignatureChoice,
} from "@editor/components/shared/signing/SignatureChoices";

interface SignControlsPanelProps {
  placementMode: boolean;
  onPlacementModeChange: (active: boolean) => void;
  onSignatureSelected: (config: SignParameters) => void;
  signatureConfig: SignParameters | null;
  hasSelectedAnnotation?: boolean;
  onDeleteSelected?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}

function placementFor(
  signature: SavedSignature | CreatedSignature,
): Partial<SignParameters> {
  const text =
    "signerName" in signature
      ? signature
      : "text" in signature
        ? signature.text
        : undefined;
  return signature.type === "text" && text
    ? {
        signatureType: "text",
        signatureData: signature.dataUrl,
        signerName: text.signerName,
        fontFamily: text.fontFamily,
        fontSize: text.fontSize,
        textColor: text.textColor,
      }
    : { signatureType: signature.type, signatureData: signature.dataUrl };
}

/** Places optional visible marks in the shared viewer; certificate submission belongs to the request panel. */
export default function SignControlsPanel({
  placementMode,
  onPlacementModeChange,
  onSignatureSelected,
  signatureConfig,
  hasSelectedAnnotation = false,
  onDeleteSelected,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}: SignControlsPanelProps) {
  const { t } = useTranslation();
  const library = useSignatureLibrary();
  const [createOpen, setCreateOpen] = useState(false);
  const [armedKey, setArmedKey] = useState<string | null>(null);
  // A signature made here without saving it, usable until the panel closes.
  const [draft, setDraft] = useState<{
    label: string;
    created: CreatedSignature;
  } | null>(null);

  // Starts with the default, else the last used, else the newest, and lists it first.
  const savedSignatures = useMemo(() => {
    const newestFirst = [...library.mine, ...library.shared].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
    const start = newestFirst.find((sig) => sig.id === library.startEntry?.key);
    return start
      ? [start, ...newestFirst.filter((sig) => sig !== start)]
      : newestFirst;
  }, [library.mine, library.shared, library.startEntry]);

  const choices = useMemo<SignatureChoice[]>(() => {
    const saved = savedSignatures.map((sig) => ({
      key: sig.id,
      label: sig.label,
      dataUrl: sig.dataUrl,
      isDefault: sig.id === library.defaultId,
      badge:
        sig.id === library.lastUsedId && sig.id !== library.defaultId
          ? t("sign.wallet.lastUsed", "Last used")
          : undefined,
    }));
    return draft
      ? [
          {
            key: DRAFT_KEY,
            label: draft.label,
            dataUrl: draft.created.dataUrl,
            badge: t("sign.wallet.unsaved", "Unsaved"),
          },
          ...saved,
        ]
      : saved;
  }, [savedSignatures, draft, library.defaultId, library.lastUsedId, t]);

  const arm = useCallback(
    (key: string, config: Partial<SignParameters>) => {
      setArmedKey(key);
      onSignatureSelected({ ...DEFAULT_PARAMETERS, ...config });
      onPlacementModeChange(true);
    },
    [onSignatureSelected, onPlacementModeChange],
  );

  // Ready to place the starting signature on open, as Sign is; this is not a choice, so it
  // does not count as a use.
  const hasArmedStart = useRef(false);
  useEffect(() => {
    if (hasArmedStart.current || library.isLoading) return;
    hasArmedStart.current = true;
    const start = savedSignatures[0];
    if (start && !signatureConfig?.signatureData)
      arm(start.id, placementFor(start));
  }, [library.isLoading, savedSignatures, signatureConfig?.signatureData, arm]);

  const { markUsed } = library;
  const pick = (choice: SignatureChoice) => {
    if (placementMode && armedKey === choice.key) {
      onPlacementModeChange(false);
      return;
    }
    if (choice.key === DRAFT_KEY && draft) {
      arm(DRAFT_KEY, placementFor(draft.created));
      return;
    }
    const sig = savedSignatures.find((s) => s.id === choice.key);
    if (!sig) return;
    markUsed(sig.id);
    arm(sig.id, placementFor(sig));
  };

  const placingKey = placementMode ? armedKey : null;
  const placingLabel =
    choices.find((choice) => choice.key === placingKey)?.label ?? null;

  useEffect(() => {
    if (!signatureConfig || createOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTypingTarget =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "CANVAS" ||
        (target as { isContentEditable?: boolean })?.isContentEditable;
      if (isTypingTarget || target?.closest('[role="dialog"]')) return;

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
        onPlacementModeChange(false);
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        onDeleteSelected?.();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    onPlacementModeChange,
    onDeleteSelected,
    onUndo,
    onRedo,
    signatureConfig,
    createOpen,
  ]);

  return (
    <section className="signing-detail__section">
      <div className="signing-detail__heading">
        <h3>{t("signingDetail.visibleSignature", "Visible signature")}</h3>
        <Group gap={4}>
          <StatusBadge tone="neutral" showDot={false} size="sm">
            {t("signingDetail.optional", "Optional")}
          </StatusBadge>
          <Tooltip
            content={t(
              "signMenu.optionalMarks",
              "Visible marks are optional. Complete & Sign also works with a certificate alone.",
            )}
          >
            <ActionIcon
              variant="tertiary"
              size="sm"
              aria-label={t(
                "signingDetail.visibleSignatureHelp",
                "About visible signatures",
              )}
            >
              <Icon name="info" size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>
      <SignatureChoices
        choices={choices}
        placingKey={placingKey}
        onPick={pick}
        onNew={() => setCreateOpen(true)}
      />
      <PlacementStatus
        placing={placingLabel}
        onStop={() => onPlacementModeChange(false)}
      />
      <Group gap="xs" grow>
        <Button
          variant="secondary"
          size="sm"
          disabled={!canUndo}
          onClick={onUndo}
          leftSection={<Icon name="undo-2" size={16} />}
        >
          {t("pageEditor.toolbar.undo", "Undo")}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={!canRedo}
          onClick={onRedo}
          leftSection={<Icon name="redo-2" size={16} />}
        >
          {t("pageEditor.toolbar.redo", "Redo")}
        </Button>
      </Group>
      {hasSelectedAnnotation && (
        <Button
          variant="tertiary"
          accent="danger"
          leftSection={<Icon name="trash" size={"1.1rem"} />}
          onClick={onDeleteSelected}
          fullWidth
        >
          {t(
            "certSign.collab.signRequest.deleteSelected",
            "Delete selected signature",
          )}
        </Button>
      )}
      {createOpen && (
        <CreateSignatureModal
          initialTab="draw"
          onClose={() => setCreateOpen(false)}
          onCreate={async (created, choice) => {
            const entry = choice ? await library.save(created, choice) : null;
            if (entry) {
              markUsed(entry.key);
              arm(entry.key, placementFor(created));
            } else {
              setDraft({
                label: defaultSignatureName(t, created.source),
                created,
              });
              arm(DRAFT_KEY, placementFor(created));
            }
            setCreateOpen(false);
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
    </section>
  );
}
