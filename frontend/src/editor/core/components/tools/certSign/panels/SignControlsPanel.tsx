import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Group, Menu, Text } from "@mantine/core";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Button } from "@editor/ui/Button";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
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
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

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

  const renderSavedSignaturePreview = useCallback(
    (sig: SavedSignature) => {
      if (sig.type === "text") {
        return (
          <span
            className={`signing-controls__preview ${privateContentClassName}`}
          >
            <Text
              size="lg"
              style={{
                fontFamily: sig.fontFamily,
                color: sig.textColor,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                maxWidth: "100%",
              }}
            >
              {sig.signerName}
            </Text>
          </span>
        );
      }

      return (
        <span
          className={`signing-controls__preview ${privateContentClassName}`}
        >
          <img
            src={sig.dataUrl}
            alt={
              sig.label ||
              t("certSign.collab.signRequest.saved.defaultLabel", "Signature")
            }
          />
        </span>
      );
    },
    [t],
  );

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

  const beginPlacement = useCallback(
    (config: Partial<SignParameters>) => {
      onSignatureSelected({ ...DEFAULT_PARAMETERS, ...config });
      onPlacementModeChange(true);
    },
    [onSignatureSelected, onPlacementModeChange],
  );

  const hasAutoSelected = useRef(false);
  useEffect(() => {
    if (hasAutoSelected.current || library.isLoading) return;
    hasAutoSelected.current = true;
    const start = savedSignatures[0];
    if (start && !signatureConfig?.signatureData)
      onSignatureSelected({ ...DEFAULT_PARAMETERS, ...placementFor(start) });
  }, [
    library.isLoading,
    savedSignatures,
    signatureConfig?.signatureData,
    onSignatureSelected,
  ]);

  const { markUsed } = library;
  const applySavedSignature = useCallback(
    (sig: SavedSignature) => {
      markUsed(sig.id);
      beginPlacement(placementFor(sig));
    },
    [beginPlacement, markUsed],
  );

  const openCreateModal = useCallback(() => setCreateOpen(true), []);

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

  if (!signatureConfig) return null;

  const previewNode =
    signatureConfig.signatureType === "text" ? (
      <Text
        size="lg"
        style={{
          fontFamily: signatureConfig.fontFamily ?? "Helvetica",
          color: signatureConfig.textColor ?? "#000000",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          maxWidth: "100%",
        }}
      >
        {(signatureConfig.signerName ?? "").trim() ||
          t("certSign.collab.signRequest.preview.textFallback", "Signature")}
      </Text>
    ) : signatureConfig.signatureData ? (
      <img
        src={signatureConfig.signatureData}
        alt={t(
          "certSign.collab.signRequest.preview.imageAlt",
          "Selected signature",
        )}
      />
    ) : (
      // Sits on the white signature sheet in both schemes, so it takes a fixed
      // accent ink rather than the scheme-dependent one.
      <Group gap={4} wrap="nowrap" c="var(--c-accent-on-light)">
        <Icon name="pen-tool" size={"0.95rem"} />
        <Text size="xs" fw={600}>
          {t("certSign.collab.signRequest.preview.create", "Add signature")}
        </Text>
      </Group>
    );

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
      {!savedSignatures.length && !signatureConfig.signatureData ? (
        <Button
          variant="secondary"
          className="signing-controls__picker"
          leftSection={<Icon name="pen-tool" size={20} />}
          onClick={openCreateModal}
          fullWidth
        >
          {t("certSign.collab.signRequest.preview.create", "Add signature")}
        </Button>
      ) : (
        <Menu withinPortal position="bottom" shadow="md" width="target">
          <Menu.Target>
            <Button
              variant="secondary"
              className="signing-controls__picker"
              fullWidth
              justify="between"
              rightSection={<Icon name="chevron-down" size={"1.1rem"} />}
              aria-label={t(
                "certSign.collab.signRequest.changeSignature",
                "Change signature",
              )}
            >
              <span
                className={`signing-controls__preview ${privateContentClassName}`}
              >
                {previewNode}
              </span>
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {savedSignatures.length ? (
              savedSignatures.map((sig) => (
                <Menu.Item
                  key={sig.id}
                  onClick={() => applySavedSignature(sig)}
                >
                  <Group gap="sm" wrap="nowrap" justify="space-between">
                    {renderSavedSignaturePreview(sig)}
                    <ActionIcon
                      as="div"
                      size="sm"
                      accent="danger"
                      variant="tertiary"
                      onClick={(e) => {
                        e.stopPropagation();
                        void library.remove(sig);
                      }}
                      aria-label={t(
                        "certSign.collab.signRequest.saved.delete",
                        "Delete signature",
                      )}
                    >
                      <Icon name="x" size={"0.9rem"} />
                    </ActionIcon>
                  </Group>
                </Menu.Item>
              ))
            ) : (
              <Menu.Item disabled>
                {t(
                  "certSign.collab.signRequest.saved.none",
                  "No saved signatures",
                )}
              </Menu.Item>
            )}
            <Menu.Divider />
            <Menu.Item
              leftSection={<Icon name="plus" size={"1rem"} />}
              onClick={openCreateModal}
            >
              {t(
                "certSign.collab.signRequest.createNewSignature",
                "Create New Signature",
              )}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      )}
      {signatureConfig.signatureData && (
        <>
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
          <SegmentedControl
            fullWidth
            value={placementMode ? "place" : "move"}
            onChange={(value) => onPlacementModeChange(value === "place")}
            options={[
              {
                value: "place",
                label: (
                  <Group gap={6} wrap="nowrap" justify="center">
                    <Icon name="pen-tool" size={"1.1rem"} />
                    <span>
                      {t("certSign.collab.signRequest.mode.place", "Place")}
                    </span>
                  </Group>
                ),
              },
              {
                value: "move",
                label: (
                  <Group gap={6} wrap="nowrap" justify="center">
                    <Icon name="move" size={"1.1rem"} />
                    <span>
                      {t("certSign.collab.signRequest.mode.move", "Move")}
                    </span>
                  </Group>
                ),
              },
            ]}
            size="sm"
            ariaLabel={t(
              "certSign.collab.signRequest.mode.title",
              "Sign or move mode",
            )}
          />
          {hasSelectedAnnotation && (
            <Button
              variant="tertiary"
              accent="danger"
              leftSection={<Icon name="trash" size={"1.1rem"} />}
              onClick={onDeleteSelected}
              disabled={!hasSelectedAnnotation}
              fullWidth
            >
              {t(
                "certSign.collab.signRequest.deleteSelected",
                "Delete selected signature",
              )}
            </Button>
          )}
          <p className="signing-detail__hint">
            {placementMode
              ? t(
                  "signingDetail.placeHint",
                  "Click on the document to place your signature.",
                )
              : t(
                  "signingDetail.moveHint",
                  "Select a signature on the document to move, resize or remove it.",
                )}
          </p>
        </>
      )}
      {createOpen && (
        <CreateSignatureModal
          initialTab="draw"
          onClose={() => setCreateOpen(false)}
          onCreate={async (created, choice) => {
            const entry = choice ? await library.save(created, choice) : null;
            if (entry) markUsed(entry.key);
            beginPlacement(placementFor(created));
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
