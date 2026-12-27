import React, {
  useState,
  useCallback,
  useRef,
  useMemo,
  useEffect,
} from "react";
import { Text, Modal, Group, Loader, Stack, Tooltip } from "@mantine/core";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Button } from "@editor/ui/Button";
import { useIsMobile } from "@editor/hooks/useIsMobile";
import { alert } from "@editor/components/toast";
import { useTranslation } from "react-i18next";
import { useFileActionTerminology } from "@editor/hooks/useFileActionTerminology";
import { useFileActionIcons } from "@editor/hooks/useFileActionIcons";
import { Icon, type IconName } from "@editor/ui/Icon";
import {
  draggable,
  dropTargetForElements,
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { StirlingFileStub } from "@editor/types/fileContext";
import { policyCategoryIcon } from "@editor/components/policies/policyCategoryIcon";
import {
  PolicyBadges,
  type FileItemPolicyRef,
} from "@editor/components/shared/PolicyBadges";
import { PolicyEnforcingOverlay } from "@editor/components/shared/PolicyEnforcingOverlay";
import { zipFileService } from "@editor/services/zipFileService";

import styles from "@editor/components/fileEditor/FileEditorThumbnail.module.css";
import { useFileContext } from "@editor/contexts/FileContext";
import { useFileSelector } from "@editor/contexts/file/fileHooks";
import { FileId } from "@editor/types/file";
import ToolChain from "@editor/components/shared/ToolChain";
import HoverActionMenu, {
  HoverAction,
} from "@editor/components/shared/HoverActionMenu";
import { CloseFilesConfirmModal } from "@editor/components/shared/CloseFilesConfirmModal";
import UploadToServerModal from "@editor/components/shared/UploadToServerModal";
import ShareFileModal from "@editor/components/shared/ShareFileModal";
import { VersionHistoryModal } from "@editor/components/filesPage/VersionHistoryModal";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { useAuth } from "@editor/auth/UseSession";
import { useFileThumbnail } from "@editor/hooks/useFileThumbnail";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { useRightsManagedPdf } from "@editor/hooks/useRightsManagedPdf";
import { Tooltip as StirlingTooltip } from "@editor/components/shared/Tooltip";
import DocumentThumbnail from "@editor/components/shared/filePreview/DocumentThumbnail";
import { LARGE_PDF_PARSE_LIMIT } from "@editor/utils/thumbnailUtils";
import { FileEditorStatusDot } from "@editor/components/fileEditor/FileEditorStatusDot";
import FileEditorFileName from "@editor/components/fileEditor/FileEditorFileName";
import { renameStoredFile } from "@editor/services/renameStoredFile";
import type { SaveTarget } from "@editor/services/saveTargets";
import { SAVES_TO_DISK } from "@editor/services/downloadService";
import { useToolEligibleFileIds } from "@editor/contexts/ToolFileEligibilityContext";
import { useDamagedFileRepair } from "@editor/contexts/DamagedFileRepairContext";

interface FileEditorThumbnailProps {
  file: StirlingFileStub;
  index: number;
  totalFiles: number;
  onCloseFile: (fileId: FileId) => void;
  onViewFile: (fileId: FileId) => void;
  onReorderFiles?: (
    sourceFileId: FileId,
    targetFileId: FileId,
    selectedFileIds: FileId[],
  ) => void;
  onDownloadFile: (fileId: FileId) => void;
  /** Saves where the toolbar's Save would; false when nothing was saved. */
  onSaveFile: (fileId: FileId) => Promise<boolean>;
  /** Unsaved against where Save sends the file. */
  unsaved?: boolean;
  /** Set when Save sends this file somewhere other than disk or a download. */
  saveTarget?: SaveTarget;
  onUnzipFile?: (fileId: FileId) => void;
  toolMode?: boolean;
  isSupported?: boolean;
  policies?: FileItemPolicyRef[];
  /** Kept mounted off-flow while an open dialog or in-place rename needs its state. */
  hidden?: boolean;
  onInteractionChange?: (fileId: FileId, active: boolean) => void;
}

function FileNameBadge({
  icon,
  tooltip,
  label,
  testId,
}: {
  icon: IconName;
  tooltip: string;
  label: string;
  testId?: string;
}) {
  return (
    <StirlingTooltip content={tooltip} position="top" maxWidth={230} arrow>
      <span
        className={styles.unlockedIndicator}
        role="img"
        aria-label={label}
        tabIndex={0}
        data-no-select
        data-testid={testId}
      >
        <Icon name={icon} size={14} />
      </span>
    </StirlingTooltip>
  );
}

const FileEditorThumbnail = ({
  file,
  onCloseFile,
  onViewFile,
  onReorderFiles,
  onDownloadFile,
  onSaveFile,
  unsaved = false,
  saveTarget,
  onUnzipFile,
  isSupported = true,
  policies = [],
  hidden = false,
  onInteractionChange,
}: FileEditorThumbnailProps) => {
  const { t } = useTranslation();
  const pdfAccess = usePdfAccess(file.id);
  const eligibleFileIds = useToolEligibleFileIds();
  const isToolSkipped =
    eligibleFileIds !== null && !eligibleFileIds.has(file.id);
  const toolSkipReason = isToolSkipped
    ? t("files.notIncludedInToolRun", "Not included in this tool run")
    : undefined;
  const { config } = useAppConfig();
  const { isAnonymous } = useAuth();
  const terminology = useFileActionTerminology();
  const icons = useFileActionIcons();
  const {
    pinFile,
    unpinFile,
    isFilePinned,
    activeFiles,
    actions: fileActions,
    openEncryptedUnlockPrompt,
  } = useFileContext();
  const isMobile = useIsMobile();

  const actualFile = useMemo(
    () => activeFiles.find((f) => f.fileId === file.id),
    [activeFiles, file.id],
  );
  const isPinned = actualFile ? isFilePinned(actualFile) : false;
  const rightsManaged = useRightsManagedPdf(actualFile, {
    openWithOnlyAccount: true,
  });
  const isRightsManaged =
    rightsManaged.status === "locked" || rightsManaged.status === "opened";

  const isZipFile = zipFileService.isZipFileStub(file);

  const hasError = useFileSelector((s) => s.ui.errorFileIds.includes(file.id));
  const isDamaged = file.processedFile?.isDamaged === true;
  const damagedRepair = useDamagedFileRepair();
  const isRepairing = damagedRepair?.repairingFileId === file.id;
  const repairBusy = damagedRepair?.repairingFileId != null;
  const pageCount = file.processedFile?.totalPages || 0;
  const {
    isEncrypted,
    thumbnail: displayThumbnail,
    isGenerating: isThumbGenerating,
  } = useFileThumbnail(file);

  // Aspect ratio from page dimensions, falling back to letter size
  const firstPage = file.processedFile?.pages?.[0];
  const firstPageRotation = firstPage?.rotation ?? 0;
  const isLandscape = firstPageRotation === 90 || firstPageRotation === 270;
  const thumbAspect = (() => {
    const w = firstPage?.width;
    const h = firstPage?.height;
    if (w && h && w > 0 && h > 0) {
      // width/height are effective (post-rotation) dims from PDFium, so use
      // them directly — no swapping needed.
      return `${w} / ${h}`;
    }
    return isLandscape ? "11 / 8.5" : "8.5 / 11";
  })();

  const handleRef = useRef<HTMLSpanElement | null>(null);
  const dragElementRef = useRef<HTMLDivElement | null>(null);

  const extUpper = useMemo(() => {
    const m = /\.([a-z0-9]+)$/i.exec(file.name ?? "");
    return (m?.[1] || "").toUpperCase();
  }, [file.name]);

  // Guests have no server storage to save or share into.
  const uploadEnabled = config?.storageEnabled === true && !isAnonymous;
  const sharingEnabled =
    uploadEnabled && config?.storageSharingEnabled === true;
  const shareLinksEnabled =
    sharingEnabled && config?.storageShareLinksEnabled === true;
  const isOwnedOrLocal = file.remoteOwnedByCurrentUser !== false;
  const isSharedFile =
    file.remoteOwnedByCurrentUser === false || file.remoteSharedViaLink;
  const localUpdatedAt = file.createdAt ?? file.lastModified ?? 0;
  const remoteUpdatedAt = file.remoteStorageUpdatedAt ?? 0;
  const isUploaded = Boolean(file.remoteStorageId);
  const isUpToDate = isUploaded && remoteUpdatedAt >= localUpdatedAt;
  const canUpload =
    uploadEnabled &&
    isOwnedOrLocal &&
    file.isLeaf &&
    (!isUploaded || !isUpToDate);
  const canShare = shareLinksEnabled && isOwnedOrLocal && file.isLeaf;

  const pageLabel = useMemo(
    () =>
      pageCount > 0 && !isRightsManaged
        ? `${pageCount} ${pageCount === 1 ? "Page" : "Pages"}`
        : "",
    [pageCount, isRightsManaged],
  );

  const dateLabel = useMemo(() => {
    const d = new Date(file.lastModified);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "2-digit",
      year: "numeric",
    }).format(d);
  }, [file.lastModified]);

  const [isDragging, setIsDragging] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showSharedEditNotice, setShowSharedEditNotice] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [enforcingDismissed, setEnforcingDismissed] = useState(false);
  const sharedEditNoticeShownRef = useRef(false);
  const policyEnforcing = policies.some((p) => p.enforcing);
  if (!policyEnforcing && enforcingDismissed) setEnforcingDismissed(false);
  const isInteractionActive =
    renaming ||
    showCloseModal ||
    showUploadModal ||
    showShareModal ||
    showSharedEditNotice ||
    showVersionHistory ||
    (policyEnforcing && enforcingDismissed);

  useEffect(() => {
    onInteractionChange?.(file.id, isInteractionActive);
    return () => onInteractionChange?.(file.id, false);
  }, [file.id, isInteractionActive, onInteractionChange]);

  useEffect(() => {
    const root = dragElementRef.current;
    if (!root) return;
    if (hidden) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && root.contains(active)) {
        const scrollRoot = root.closest<HTMLElement>(".file-editor-content");
        if (scrollRoot) {
          scrollRoot.focus({ preventScroll: true });
        } else {
          active.blur();
        }
      }
    }
    root.toggleAttribute("inert", hidden);
  }, [hidden]);

  const fileElementRef = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;

      dragElementRef.current = element;

      // Text in an input inside a native draggable can't be selected with
      // the mouse, so the card stops being draggable while it's renamed.
      const dragCleanup = renaming
        ? undefined
        : draggable({
            element,
            getInitialData: () => ({
              type: "file",
              fileId: file.id,
              fileName: file.name,
              selectedFiles: [file.id],
            }),
            onDragStart: () => setIsDragging(true),
            onDrop: () => setIsDragging(false),
          });

      const dropCleanup = dropTargetForElements({
        element,
        getData: () => ({
          type: "file",
          fileId: file.id,
        }),
        canDrop: ({ source }) => {
          const sourceData = source.data;
          return sourceData.type === "file" && sourceData.fileId !== file.id;
        },
        onDrop: ({ source }) => {
          const sourceData = source.data;
          if (sourceData.type === "file" && onReorderFiles) {
            const sourceFileId = sourceData.fileId as FileId;
            const selectedFileIds = sourceData.selectedFiles as FileId[];
            onReorderFiles(sourceFileId, file.id, selectedFileIds);
          }
        },
      });

      return () => {
        dragCleanup?.();
        dropCleanup();
      };
    },
    [file.id, file.name, onReorderFiles, renaming],
  );

  const renameFile = useCallback(
    async (name: string) => {
      const saved = await renameStoredFile(
        file,
        name,
        fileActions.updateStirlingFileStub,
      );
      if (!saved) {
        throw new Error(
          t("fileSidebar.rename.error", "Could not rename the file."),
        );
      }
    },
    [file, fileActions, t],
  );

  const handleCloseWithConfirmation = useCallback(
    () => setShowCloseModal(true),
    [],
  );
  const handleCancelClose = useCallback(() => setShowCloseModal(false), []);

  const handleConfirmClose = useCallback(() => {
    onCloseFile(file.id);
    alert({
      alertType: "neutral",
      title: t("fileEditor.closedFile", "Closed {{name}}", { name: file.name }),
      privateTitle: true,
      expandable: false,
      durationMs: 3500,
    });
    setShowCloseModal(false);
  }, [file.id, file.name, onCloseFile, t]);

  const handleSaveAndClose = useCallback(async () => {
    if (!(await onSaveFile(file.id))) {
      setShowCloseModal(false);
      return;
    }
    onCloseFile(file.id);
    alert({
      alertType: "success",
      title: t("fileEditor.savedAndClosed", "Saved and closed {{name}}", {
        name: file.name,
      }),
      privateTitle: true,
      expandable: false,
      durationMs: 3500,
    });
    setShowCloseModal(false);
  }, [file.id, file.name, onCloseFile, onSaveFile, t]);

  // The overlay swallows clicks, so a run that never settles would leave the card
  // unusable with no way out. Dismissible, like the viewer's; resets per run.
  // The policy currently enforcing, so the overlay's icon/spinner match that
  // policy's badge instead of a fixed blue.
  const enforcingPolicy = policies.find((p) => p.enforcing);
  // A non-blocking run (e.g. classification tagging) — indicated by a small
  // top-right chip instead of the blocking overlay.
  const backgroundPolicy = policies.find((p) => p.background && !p.enforcing);

  const hoverActions = useMemo<HoverAction[]>(() => {
    const targetLabel = saveTarget?.saveLabel(file);
    // A plain "Save" beside the save to another home would read as that save.
    const downloadLabel =
      saveTarget && SAVES_TO_DISK
        ? t("saveFile.menu.saveCopy", "Save a copy...")
        : terminology.download;
    const uploadLabel = isUploaded
      ? t("fileManager.updateOnServer", "Update on Server")
      : t("fileManager.uploadToServer", "Upload to Server");
    const enforcingTooltip = (action: string): React.ReactNode => (
      <Stack gap={4} py={2} w={180}>
        <Group gap={6} wrap="nowrap">
          <Icon name="shield" size={13} />
          <Text size="xs" fw={600}>
            {t(
              "policy.blockingAction",
              "{{action}} blocked while enforcing policy, please wait...",
              { action },
            )}
          </Text>
        </Group>
        <Loader size="xs" />
      </Stack>
    );
    return [
      {
        id: "view",
        icon: <Icon name="eye" size={20} />,
        label: t("openInViewer", "Open in Viewer"),
        onClick: (e) => {
          e.stopPropagation();
          onViewFile(file.id);
        },
      },
      {
        id: "repair",
        icon: <Icon name="wrench" size={20} />,
        label: t("damagedPdf.repair", "Repair"),
        disabled: policyEnforcing || repairBusy,
        tooltip: policyEnforcing
          ? enforcingTooltip(t("damagedPdf.repair", "Repair"))
          : undefined,
        onClick: (e) => {
          e.stopPropagation();
          damagedRepair?.repair(file.id);
        },
        hidden: !isDamaged || !damagedRepair,
      },
      {
        id: "pin",
        icon: <Icon name="pin" size={20} filled={isPinned} />,
        label: isPinned
          ? t("unpin", "Unpin File (replace after tool run)")
          : t("pin", "Pin File (keep active after tool run)"),
        dataTour: "file-card-pin",
        onClick: (e) => {
          e.stopPropagation();
          if (actualFile) {
            if (isPinned) {
              unpinFile(actualFile);
              alert({
                alertType: "neutral",
                title: t("fileEditor.unpinnedFile", "Unpinned {{name}}", {
                  name: file.name,
                }),
                privateTitle: true,
                expandable: false,
                durationMs: 3000,
              });
            } else {
              pinFile(actualFile);
              alert({
                alertType: "success",
                title: t("fileEditor.pinnedFile", "Pinned {{name}}", {
                  name: file.name,
                }),
                privateTitle: true,
                expandable: false,
                durationMs: 3000,
              });
            }
          }
        },
      },
      ...(saveTarget && targetLabel
        ? [
            {
              id: "saveToTarget",
              icon: <Icon name={saveTarget.icon} size={20} />,
              label: targetLabel,
              disabled: policyEnforcing || saveTarget.saving === file.id,
              tooltip: policyEnforcing
                ? enforcingTooltip(targetLabel)
                : undefined,
              onClick: (e: React.MouseEvent) => {
                e.stopPropagation();
                void onSaveFile(file.id);
              },
            },
          ]
        : []),
      {
        id: "download",
        icon: <Icon name={icons.download} size={20} />,
        label: downloadLabel,
        disabled: policyEnforcing,
        tooltip: policyEnforcing ? enforcingTooltip(downloadLabel) : undefined,
        onClick: (e) => {
          e.stopPropagation();
          onDownloadFile(file.id);
        },
      },
      ...(canUpload
        ? [
            {
              id: "upload",
              icon: <Icon name="cloud-upload" size={20} />,
              label: uploadLabel,
              disabled: policyEnforcing,
              tooltip: policyEnforcing
                ? enforcingTooltip(uploadLabel)
                : undefined,
              onClick: (e: React.MouseEvent) => {
                e.stopPropagation();
                setShowUploadModal(true);
              },
            },
          ]
        : []),
      ...(canShare
        ? [
            {
              id: "share",
              icon: <Icon name="link" size={20} />,
              label: t("fileManager.share", "Share"),
              disabled: policyEnforcing,
              tooltip: policyEnforcing
                ? enforcingTooltip(t("fileManager.share", "Share"))
                : undefined,
              onClick: (e: React.MouseEvent) => {
                e.stopPropagation();
                setShowShareModal(true);
              },
            },
          ]
        : []),
      {
        id: "unzip",
        icon: <Icon name="archive-restore" size={20} />,
        label: t("fileManager.unzip", "Unzip"),
        onClick: (e) => {
          e.stopPropagation();
          if (onUnzipFile) {
            onUnzipFile(file.id);
            alert({
              alertType: "success",
              title: t("fileEditor.unzipping", "Unzipping {{name}}", {
                name: file.name,
              }),
              privateTitle: true,
              expandable: false,
              durationMs: 2500,
            });
          }
        },
        hidden: !isZipFile || !onUnzipFile,
      },
      {
        id: "versionHistory",
        icon: <Icon name="rotate-ccw-clock" size={20} />,
        label: t("fileManager.versionHistory", "Version history"),
        onClick: (e) => {
          e.stopPropagation();
          setShowVersionHistory(true);
        },
        hidden: (file.versionNumber ?? 1) <= 1,
      },
      {
        id: "close",
        icon: <Icon name="x" size={20} />,
        label: t("close", "Close"),
        onClick: (e) => {
          e.stopPropagation();
          handleCloseWithConfirmation();
        },
        color: "red",
      },
    ];
  }, [
    t,
    file.id,
    file.name,
    file.versionNumber,
    isZipFile,
    isPinned,
    isDamaged,
    damagedRepair,
    repairBusy,
    actualFile,
    terminology,
    onViewFile,
    onDownloadFile,
    onSaveFile,
    saveTarget,
    file,
    onUnzipFile,
    handleCloseWithConfirmation,
    policyEnforcing,
    canUpload,
    canShare,
    isUploaded,
    pinFile,
    unpinFile,
  ]);

  const handleCardClick = () => {
    if (!isSupported) return;
    if (hasError) {
      try {
        fileActions.clearFileError(file.id);
      } catch (_e) {
        void _e;
      }
    }
    if (isSharedFile && !sharedEditNoticeShownRef.current) {
      sharedEditNoticeShownRef.current = true;
      setShowSharedEditNotice(true);
    }
  };

  const handleCardDoubleClick = () => {
    if (!isSupported) return;
    onViewFile(file.id);
  };

  const metaLine = [dateLabel, extUpper ? `${extUpper} file` : "", pageLabel]
    .filter(Boolean)
    .join(" - ");

  return (
    <div
      ref={fileElementRef}
      data-file-id={file.id}
      data-testid="file-thumbnail"
      data-tour="file-card-checkbox"
      data-supported={isSupported}
      data-tool-skipped={isToolSkipped}
      title={toolSkipReason}
      aria-description={toolSkipReason}
      className={`${styles.card} select-none`}
      aria-hidden={hidden || undefined}
      style={{
        opacity: isDragging ? 0.9 : 1,
        ...(hidden
          ? {
              position: "absolute",
              left: -10000,
              top: 0,
              pointerEvents: "none",
            }
          : {}),
      }}
      tabIndex={hidden ? -1 : 0}
      role="listitem"
      onClick={handleCardClick}
      onDoubleClick={handleCardDoubleClick}
    >
      <div className={styles.thumbInner}>
        {/* Thumbnail area */}
        <div className={styles.thumbWrap}>
          {/* thumbUnit groups toolchain + card so they center together, keeping text tight above the card */}
          <div className={styles.thumbUnit}>
            {/* Tool chain bar — always rendered for consistent height, content only when history exists */}
            <div className={styles.toolChainBar}>
              {file.toolHistory && file.toolHistory.length > 0 && (
                <ToolChain
                  toolChain={file.toolHistory}
                  displayStyle="text"
                  size="xs"
                  maxWidth="100%"
                  color="var(--mantine-color-gray-7)"
                />
              )}
            </div>

            <div
              className={styles.thumbContainer}
              data-supported={isSupported}
              style={{ "--thumb-aspect": thumbAspect } as React.CSSProperties}
            >
              {/* Error overlay */}
              {hasError && (
                <div className={styles.errorOverlay}>
                  <span className={styles.errorPill}>
                    {t("error._value", "Error")}
                  </span>
                </div>
              )}

              {isDamaged && !hasError && (
                <div className={styles.errorOverlay}>
                  <Stack align="center" gap="xs">
                    <Tooltip
                      label={t(
                        "damagedPdf.description",
                        "This PDF is damaged and can't be opened.",
                      )}
                      withArrow
                    >
                      <span className={styles.errorPill}>
                        {t("damagedPdf.label", "Damaged")}
                      </span>
                    </Tooltip>
                    {damagedRepair && (
                      <Button
                        size="sm"
                        className={styles.damagedRepairButton}
                        loading={isRepairing}
                        disabled={
                          policyEnforcing || (repairBusy && !isRepairing)
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          damagedRepair.repair(file.id);
                        }}
                      >
                        {t("damagedPdf.repair", "Repair")}
                      </Button>
                    )}
                  </Stack>
                </div>
              )}

              {/* Policy enforcement overlay — shown while any policy is in-flight */}
              <PolicyEnforcingOverlay
                enforcing={policyEnforcing && !enforcingDismissed}
                zIndex={2}
                onDismiss={() => setEnforcingDismissed(true)}
                accentVar={enforcingPolicy?.accentColor}
                policyKey={enforcingPolicy?.id}
              />

              {/* Thumbnail image or loading state */}
              <DocumentThumbnail
                file={file}
                thumbnail={displayThumbnail || undefined}
                isEncrypted={isEncrypted}
                isLoading={
                  !isEncrypted &&
                  !isDamaged &&
                  !displayThumbnail &&
                  // No thumbnail is ever produced at/above the parse limit, so
                  // without this the spinner has no terminal state.
                  file.size < LARGE_PDF_PARSE_LIMIT &&
                  (isThumbGenerating ||
                    file.type?.startsWith("application/pdf") ||
                    file.type?.startsWith("image/"))
                }
                iconSize="6rem"
                imgClassName={styles.thumbImage}
                onImageError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />

              {backgroundPolicy && (
                <Tooltip
                  label={t("policy.badgeRunning", "{{name}} running...", {
                    name: backgroundPolicy.name,
                  })}
                  withArrow
                >
                  <span className={styles.thumbBadgesRight}>
                    <span
                      className={styles.backgroundPolicyPill}
                      style={{ color: backgroundPolicy.accentColor }}
                    >
                      {policyCategoryIcon(backgroundPolicy.id, 14)}
                      <Loader size={10} color={backgroundPolicy.accentColor} />
                    </span>
                  </span>
                </Tooltip>
              )}

              {/* Badges — top-left: version, pin, ownership, encrypted */}
              <div className={styles.thumbBadges}>
                <span
                  className={styles.versionBadgeThumb}
                  data-testid="file-version-badge"
                >
                  v{file.versionNumber}
                </span>
                {isPinned && (
                  <span className={styles.pinnedBadge}>
                    <Icon name="pin" size={12} filled />
                  </span>
                )}
                {isSharedFile && !isOwnedOrLocal && (
                  <span className={styles.ownershipBadge}>
                    {t("fileManager.sharedWithYou", "Shared")}
                  </span>
                )}
                {isEncrypted && (
                  <Tooltip
                    label={t(
                      "encryptedPdfUnlock.unlockPrompt",
                      "Unlock PDF to continue",
                    )}
                  >
                    <ActionIcon
                      size="sm"
                      accent="warning"
                      aria-label={t(
                        "encryptedPdfUnlock.unlockPrompt",
                        "Unlock PDF to continue",
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEncryptedUnlockPrompt(file.id);
                      }}
                      style={{ pointerEvents: "auto" }}
                    >
                      <Icon name="lock-open" size={12} />
                    </ActionIcon>
                  </Tooltip>
                )}
              </div>

              <FileEditorStatusDot
                file={file}
                target={
                  saveTarget
                    ? { unsaved, label: saveTarget.statusLabel(unsaved) }
                    : undefined
                }
              />
            </div>
          </div>
          {/* end thumbUnit */}

          {/* Drag handle */}
          <span ref={handleRef} className={styles.dragHandle} aria-hidden>
            <Icon name="grip-vertical" size={20} />
          </span>
        </div>

        {/* Hover action menu — visibility driven by CSS on desktop, always shown on mobile */}
        <HoverActionMenu
          show={isMobile}
          actions={hoverActions}
          position="outside"
          visibility="cssHover"
        />
      </div>

      {/* File name + meta */}
      <div className={styles.fileText}>
        <p className={styles.fileName}>
          <FileEditorFileName
            file={file}
            editing={renaming}
            onEditingChange={setRenaming}
            onRename={renameFile}
            commitOnBlur={!hidden}
          />
          {isRightsManaged ? (
            <FileNameBadge
              icon="shield"
              tooltip={t(
                "rightsManagedPdf.title",
                "Protected by Microsoft Purview",
              )}
              label={t(
                "rightsManagedPdf.title",
                "Protected by Microsoft Purview",
              )}
              testId="rights-managed-badge"
            />
          ) : (
            pdfAccess?.encrypted && (
              <FileNameBadge
                icon="lock-open"
                tooltip={t(
                  "encryptedPdfUnlock.sessionSuccessBody",
                  "Unlocked for this session. Password protection is retained.",
                )}
                label={t(
                  "encryptedPdfUnlock.sessionSuccessTitle",
                  "PDF unlocked",
                )}
              />
            )
          )}
          <PolicyBadges policies={policies} className={styles.fileNameBadges} />
        </p>
        <p className={styles.fileMeta}>{metaLine}</p>
      </div>

      <CloseFilesConfirmModal
        opened={showCloseModal}
        message={
          unsaved
            ? t("confirmCloseUnsaved", "This file has unsaved changes.")
            : t(
                "confirmCloseMessage",
                "Are you sure you want to close this file?",
              )
        }
        files={[{ id: file.id, name: file.name }]}
        closeLabel={
          unsaved
            ? t("confirmCloseDiscard", "Discard changes and close")
            : t("confirmCloseConfirm", "Close File")
        }
        onClose={handleConfirmClose}
        onCancel={handleCancelClose}
        onSave={unsaved ? handleSaveAndClose : undefined}
      />

      {/* Shared edit notice modal */}
      <Modal
        opened={showSharedEditNotice}
        onClose={() => setShowSharedEditNotice(false)}
        title={t("fileManager.sharedEditNoticeTitle", "Read-only server copy")}
        centered
        size="auto"
      >
        <Stack gap="md">
          <Text size="sm">
            {t(
              "fileManager.sharedEditNoticeBody",
              "You do not have edit rights to the server version of this file. Any edits you make will be saved as a local copy.",
            )}
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button onClick={() => setShowSharedEditNotice(false)}>
              {t("fileManager.sharedEditNoticeConfirm", "Got it")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {canUpload && (
        <UploadToServerModal
          opened={showUploadModal}
          onClose={() => setShowUploadModal(false)}
          file={file}
        />
      )}
      {canShare && (
        <ShareFileModal
          opened={showShareModal}
          onClose={() => setShowShareModal(false)}
          file={file}
        />
      )}
      <VersionHistoryModal
        opened={showVersionHistory}
        onClose={() => setShowVersionHistory(false)}
        file={file}
      />
    </div>
  );
};

export default React.memo(FileEditorThumbnail);
