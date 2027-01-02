import React, { useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { Group, Loader, Menu, Stack, Text, Tooltip } from "@mantine/core";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import type { FileId } from "@editor/types/file";
import { FileDocIcon } from "@editor/components/shared/FileDocIcon";
import {
  PolicyBadges,
  type FileItemPolicyRef,
} from "@editor/components/shared/PolicyBadges";
import { getFileDocVariant } from "@editor/components/shared/filePreview/getFileTypeIcon";
import { useLazyThumbnail } from "@editor/hooks/useLazyThumbnail";
import { useInViewport } from "@editor/hooks/useInViewport";
import { useFileActionIcons } from "@editor/hooks/useFileActionIcons";
import { useFileActionTerminology } from "@editor/hooks/useFileActionTerminology";
import { formatFileSize, IMAGE_EXTENSIONS } from "@editor/utils/fileUtils";
import { normalizeLanguageCode } from "@editor/i18n/languages";
import "@editor/components/shared/FileSidebarFileItem.css";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { Tooltip as AppTooltip } from "@editor/components/shared/Tooltip";
import { OneDriveOriginTooltip } from "@editor/components/shared/OneDriveOriginTooltip";
import { RevealInFileManagerMenuItem } from "@editor/components/shared/RevealInFileManagerMenuItem";

export function getFileExtension(name: string): string {
  const parts = name.split(".");
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "";
}

/** Characters of the name kept beside the extension when the middle is cut. */
const NAME_TAIL_CHARS = 6;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Splits a file name for middle truncation: the head takes the ellipsis, the tail
 * always shows. The end of a name (extension, "v2", "final", a date) is usually
 * what tells similar files apart, so it is the part worth keeping.
 */
export function splitFileName(name: string): [head: string, tail: string] {
  const dot = name.lastIndexOf(".");
  // A long "extension" is just a dot inside the name, not a file type.
  const extLength = dot > 0 && name.length - dot <= 10 ? name.length - dot : 0;
  const target = Math.max(0, name.length - extLength - NAME_TAIL_CHARS);
  // Back to the nearest whole character, so an emoji or accented letter is
  // never split across the two parts.
  let cut = 0;
  for (const { index } of graphemes.segment(name)) {
    if (index > target) break;
    cut = index;
  }
  return [name.slice(0, cut), name.slice(cut)];
}

export type DateGroup =
  | "today"
  | "yesterday"
  | "thisWeek"
  | "thisMonth"
  | "older";

export function getDateGroup(lastModified: number | undefined): DateGroup {
  if (!lastModified) return "older";
  const now = new Date();
  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const d = new Date(lastModified);
  const fileDay = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
  ).getTime();
  const daysAgo = (today - fileDay) / 86400000;
  if (daysAgo < 1) return "today";
  if (daysAgo < 2) return "yesterday";
  if (daysAgo < 7) return "thisWeek";
  if (daysAgo < 30) return "thisMonth";
  return "older";
}

const DEFAULT_DATE_LOCALE = "en-US";

// Tibetan translations ship under zh-BO; Intl treats that tag as Chinese.
const DATE_LOCALE_ALIASES: Record<string, string> = { "zh-BO": "bo" };

function dateLocale(locale: string): string {
  const normalized = normalizeLanguageCode(locale);
  const mapped = DATE_LOCALE_ALIASES[normalized] ?? normalized;
  try {
    return Intl.getCanonicalLocales(mapped)[0] ?? DEFAULT_DATE_LOCALE;
  } catch {
    return DEFAULT_DATE_LOCALE;
  }
}

function capitalizeLabel(label: string, locale: string): string {
  if (!label) return label;
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
}

export function formatFileDate(lastModifiedTs: number, locale: string): string {
  const resolvedLocale = dateLocale(locale);
  const lastModified = lastModifiedTs ? new Date(lastModifiedTs) : new Date();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const fileDay = new Date(
    lastModified.getFullYear(),
    lastModified.getMonth(),
    lastModified.getDate(),
  );

  if (fileDay.getTime() === today.getTime()) {
    return lastModified
      .toLocaleTimeString(resolvedLocale, {
        hour: "numeric",
        minute: "2-digit",
      })
      .toLowerCase();
  }
  if (fileDay.getTime() === yesterday.getTime()) {
    return capitalizeLabel(
      new Intl.RelativeTimeFormat(resolvedLocale, { numeric: "auto" }).format(
        -1,
        "day",
      ),
      resolvedLocale,
    );
  }
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  if (fileDay >= weekAgo) {
    return lastModified.toLocaleDateString(resolvedLocale, { weekday: "long" });
  }
  return lastModified.toLocaleDateString(resolvedLocale, {
    month: "short",
    day: "numeric",
  });
}

function CheckIcon({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <Icon
      name="check"
      size={14}
      strokeWidth={3}
      className={className}
      style={style}
    />
  );
}

function getSidebarFileIcon(ext: string): React.ReactElement {
  const cls = "file-sidebar-file-icon file-sidebar-file-icon-hover-hide";
  return <FileDocIcon className={cls} variant={getFileDocVariant(ext)} />;
}

export interface FileItemProps {
  fileId: FileId;
  name: string;
  size?: number;
  lastModified?: number;
  isSelected: boolean;
  isActive: boolean;
  isViewedInViewer: boolean;
  isToolSkipped?: boolean;
  thumbnailUrl?: string;
  isEncrypted?: boolean;
  isRightsManaged?: boolean;
  onClick: (fileId: FileId) => void;
  onEyeClick: (fileId: FileId, e: React.MouseEvent) => void;
  /** Policies that have run on this file — rendered as small shield badges. */
  policies?: FileItemPolicyRef[];
  /** The file's primary classification label (display name), shown in the meta
   *  row in place of the file type when present. */
  primaryLabel?: string;
  /** Delete (local only) from the kebab menu. Omit to hide the menu's delete. */
  onDelete?: (fileId: FileId) => void;
  /** Download a copy (desktop: save a copy) from the kebab menu. */
  onDownload?: (fileId: FileId) => void;
  /** Rename the file from the kebab menu. */
  onRename?: (fileId: FileId) => void;
  /** Save a second copy of the file into the library. */
  onDuplicate?: (fileId: FileId) => void;
  /** Desktop only: open the file in its own window. Omit where unsupported. */
  onOpenInNewWindow?: (fileId: FileId) => void;
  /** The file on disk this one is linked to, offered in the OS file manager. */
  localFilePath?: string;
  /** Save to cloud from the kebab menu. */
  onSaveToCloud?: (fileId: FileId) => void;
  /** Whether the upload-to-server menu item is offered (storage on, signed in). */
  canSaveToCloud?: boolean;
  /** File already lives on the server - shows a cloud badge + "Update" label. */
  isUploadedToCloud?: boolean;
  onSaveToOneDrive?: (fileId: FileId) => void;
  onSaveCopyToOneDrive?: (fileId: FileId) => void;
  onSaveToOneDriveFolder?: (fileId: FileId) => void;
  hasOneDriveOrigin?: boolean;
  /** Edited since the last save, and Save sends this file to OneDrive. */
  oneDriveUnsaved?: boolean;
  oneDriveName?: string;
  onOpenInOneDrive?: (fileId: FileId) => void;
  savingToOneDrive?: boolean;
  /** Open the version-history modal. Only shown when hasVersionHistory. */
  onVersionHistory?: (fileId: FileId) => void;
  /** Whether this file has more than one version (drives the menu item). */
  hasVersionHistory?: boolean;
  /** The stored bytes are gone (WebKit lost the blob's backing store). The row
   *  says so instead of pretending the file can open. */
  dataUnavailable?: boolean;
  /** The PDF could not be parsed; the row offers Repair instead. */
  isDamaged?: boolean;
  onRepair?: (fileId: FileId) => void;
}

/** One kebab row. `disabledReason`, when set, greys the row out and says why. */
function FileMenuItem({
  disabledReason,
  icon,
  color,
  onClick,
  children,
  testId,
}: {
  disabledReason?: React.ReactNode;
  icon: React.ReactNode;
  color?: string;
  testId?: string;
  onClick: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip
      label={disabledReason}
      disabled={!disabledReason}
      position="left"
      offset={6}
      withArrow
    >
      {/* Disabled items swallow pointer events, so the tooltip needs a live wrapper. */}
      <div>
        <Menu.Item
          disabled={Boolean(disabledReason)}
          color={color}
          leftSection={icon}
          data-testid={testId}
          onClick={(e) => {
            e.stopPropagation();
            onClick(e);
          }}
        >
          {children}
        </Menu.Item>
      </div>
    </Tooltip>
  );
}

// Memoized: sidebar rows bail out unless THEIR props change, so one file's
// update (e.g. a new version landing) re-renders one row, not the whole list.
export const FileItem = React.memo(function FileItem({
  fileId,
  name,
  size,
  lastModified,
  isSelected,
  isActive,
  isViewedInViewer,
  isToolSkipped = false,
  dataUnavailable,
  isDamaged = false,
  isRightsManaged = false,
  onRepair,
  thumbnailUrl,
  isEncrypted,
  onClick,
  onEyeClick,
  policies = [],
  primaryLabel,
  onDelete,
  onDownload,
  onRename,
  onDuplicate,
  onOpenInNewWindow,
  localFilePath,
  onSaveToCloud,
  canSaveToCloud = false,
  isUploadedToCloud = false,
  onSaveToOneDrive,
  onSaveCopyToOneDrive,
  onSaveToOneDriveFolder,
  hasOneDriveOrigin = false,
  oneDriveUnsaved = false,
  oneDriveName,
  onOpenInOneDrive,
  savingToOneDrive = false,
  onVersionHistory,
  hasVersionHistory = false,
}: FileItemProps) {
  const { t, i18n } = useTranslation();
  const rightsManagedLabel = t(
    "rightsManagedPdf.title",
    "Protected by Microsoft Purview",
  );
  const oneDriveBadgeLabel = oneDriveUnsaved
    ? t("oneDriveSave.status.unsaved", "Changes not saved to OneDrive yet")
    : t("oneDriveSave.fromOneDrive", "From OneDrive");
  const toolSkipReason = isToolSkipped
    ? t("files.notIncludedInToolRun", "Not included in this tool run")
    : undefined;
  const terminology = useFileActionTerminology();
  const downloadIcon = useFileActionIcons().download;
  const ext = getFileExtension(name);
  const dateLabel = lastModified
    ? formatFileDate(lastModified, i18n.language)
    : "";
  const typeLabel = ext ? ext.toUpperCase() : "File";
  const metaLine = [typeLabel, size ? formatFileSize(size) : null, dateLabel]
    .filter(Boolean)
    .join(" · ");

  const policyEnforcing = policies.some((p) => p.enforcing);
  const enforcingTooltip = (action: string): React.ReactNode => (
    <Stack gap={6} py={2} w={200}>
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

  // Why an action can't run right now: a policy is rewriting the file, or its
  // bytes are gone. `needsBytes` actions are the ones that read the file.
  const blockedReason = (
    action: string,
    needsBytes = true,
  ): React.ReactNode | null => {
    if (policyEnforcing) return enforcingTooltip(action);
    if (needsBytes && dataUnavailable)
      return t(
        "fileSidebar.fileItem.dataLostTooltip",
        "Couldn't find this file's contents. Add it again to keep working with it.",
      );
    return null;
  };

  const oneDriveBlockedReason = (action: string): React.ReactNode | null =>
    savingToOneDrive
      ? t("oneDriveSave.saving", "Saving to OneDrive...")
      : blockedReason(action);
  const updateInOneDriveLabel = t(
    "oneDriveSave.updateOriginal",
    "Update in OneDrive",
  );
  const saveCopyToOneDriveLabel = t(
    "oneDriveSave.saveCopyToOneDrive",
    "Save a copy in OneDrive",
  );
  const saveToOneDriveFolderLabel = t(
    "oneDriveSave.uploadToOneDrive",
    "Upload to OneDrive...",
  );

  const viewerLabel = isViewedInViewer
    ? t("fileSidebar.fileItem.closeViewer", "Close viewer")
    : t("fileSidebar.fileItem.openInViewer", "Open in viewer");

  // Only use raster thumbnails for PDFs and images — everything else uses scalable SVG icons
  const useRasterThumb = ext === "pdf" || IMAGE_EXTENSIONS.has(ext);
  const itemRef = useRef<HTMLDivElement>(null);
  const isNearViewport = useInViewport(itemRef);
  const resolvedThumbnail = useLazyThumbnail(
    fileId,
    size ?? 0,
    useRasterThumb ? thumbnailUrl : undefined,
    isEncrypted,
    isNearViewport,
  );

  const [hoverRect, setHoverRect] = useState<DOMRect | null>(null);
  const [menuOpened, setMenuOpened] = useState(false);
  // Width the full-name tooltip may take, or null while it is closed.
  const [nameTooltipWidth, setNameTooltipWidth] = useState<number | null>(null);
  const nameHeadRef = useRef<HTMLSpanElement>(null);
  const nameTailRef = useRef<HTMLSpanElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const [nameHead, nameTail] = splitFileName(name);

  // Hovering or focusing slides the name in to clear the buttons, so whether it
  // gets cut is judged against the room it will have, not the width it has now.
  const openNameTooltipIfCut = useCallback(() => {
    const row = itemRef.current;
    const head = nameHeadRef.current;
    const tail = nameTailRef.current;
    const info = infoRef.current;
    if (!row || !head || !tail || !info) return;
    // Hovered and viewed rows show both buttons; a focused one only the kebab.
    const bothButtons = row.matches(":hover, .viewed");
    const reserve = parseFloat(
      getComputedStyle(row).getPropertyValue(
        bothButtons
          ? "--file-sidebar-actions-reserve"
          : "--file-sidebar-kebab-reserve",
      ),
    );
    const nameLeft = head.getBoundingClientRect().left;
    const room = info.getBoundingClientRect().right - reserve - nameLeft;
    if (head.scrollWidth + tail.offsetWidth <= room) return;
    // As wide as the row: centred on the name, that still ends inside the row,
    // clear of the thumbnail preview that opens beside it.
    setNameTooltipWidth(row.getBoundingClientRect().width);
  }, []);

  const handleMouseEnter = useCallback(() => {
    setHoverRect(itemRef.current?.getBoundingClientRect() ?? null);
    openNameTooltipIfCut();
  }, [openNameTooltipIfCut]);

  // Pointer and keyboard each keep the tooltip open while the other leaves.
  const handleMouseLeave = useCallback(() => {
    setHoverRect(null);
    if (!itemRef.current?.matches(":focus-visible")) setNameTooltipWidth(null);
  }, []);

  const handleFocus = useCallback(
    (e: React.FocusEvent) => {
      if (e.target === e.currentTarget) openNameTooltipIfCut();
    },
    [openNameTooltipIfCut],
  );

  const handleBlur = useCallback((e: React.FocusEvent) => {
    if (e.target === e.currentTarget && !e.currentTarget.matches(":hover"))
      setNameTooltipWidth(null);
  }, []);

  // Reactive: tooltip appears as soon as both hover rect and thumbnail are ready.
  // The kebab suppresses it - two cards floating off one row read as a glitch.
  const thumbPos =
    hoverRect && resolvedThumbnail && !menuOpened
      ? {
          top: hoverRect.top + hoverRect.height / 2,
          left: hoverRect.right + 10,
        }
      : null;

  return (
    <>
      <div
        ref={itemRef}
        data-tool-skipped={isToolSkipped}
        title={toolSkipReason}
        aria-description={toolSkipReason}
        className={`file-sidebar-file-item${isSelected ? " selected" : ""}${isActive ? " active" : ""}${isViewedInViewer ? " viewed" : ""}`}
        onClick={() => onClick(fileId)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) =>
          e.target === e.currentTarget && e.key === "Enter" && onClick(fileId)
        }
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
      >
        <div className="file-sidebar-file-icon-wrapper">
          {isSelected ? (
            <div className="file-sidebar-file-check">
              <CheckIcon className="file-sidebar-check-svg" />
            </div>
          ) : (
            <>
              <div className="file-sidebar-file-checkbox-hover" />
              {getSidebarFileIcon(ext)}
            </>
          )}
        </div>
        <div ref={infoRef} className="file-sidebar-file-info">
          <AppTooltip
            content={<PrivateContent>{name}</PrivateContent>}
            open={nameTooltipWidth !== null && !menuOpened}
            position="top"
            arrow
            maxWidth={nameTooltipWidth ?? undefined}
            containerStyle={{ pointerEvents: "none", overflowWrap: "anywhere" }}
          >
            <span
              className={`file-sidebar-file-name${isSelected ? " selected" : ""} ${privateContentClassName}`}
            >
              <span ref={nameHeadRef} className="file-sidebar-file-name-head">
                {nameHead}
              </span>
              <span ref={nameTailRef} className="file-sidebar-file-name-tail">
                {nameTail}
              </span>
            </span>
          </AppTooltip>
          <span className="file-sidebar-file-meta-row">
            <span
              className={`file-sidebar-file-meta${isRightsManaged && !primaryLabel ? " keep-width" : ""}`}
            >
              {primaryLabel ? (
                <>
                  {primaryLabel}
                  {primaryLabel && dateLabel ? " • " : ""}
                  {dateLabel}
                </>
              ) : (
                <>
                  {dateLabel}
                  {dateLabel && typeLabel ? " · " : ""}
                  {typeLabel}
                </>
              )}
            </span>
            {dataUnavailable && (
              <Tooltip
                label={t(
                  "fileSidebar.fileItem.dataLostTooltip",
                  "Couldn't find this file's contents. Add it again to keep working with it.",
                )}
                withArrow
                position="top"
              >
                <span className="file-sidebar-datalost-badge" data-no-select>
                  <Icon name="circle-alert" size={"0.85rem"} />
                  {t("fileSidebar.fileItem.dataLost", "Data lost")}
                </span>
              </Tooltip>
            )}
            {isDamaged && !dataUnavailable && (
              <Tooltip
                label={t(
                  "damagedPdf.description",
                  "This PDF is damaged and can't be opened.",
                )}
                withArrow
                position="top"
              >
                <span className="file-sidebar-datalost-badge" data-no-select>
                  <Icon name="circle-alert" size={"0.85rem"} />
                  {t("damagedPdf.label", "Damaged")}
                </span>
              </Tooltip>
            )}
            {hasOneDriveOrigin && (
              <Tooltip
                label={<OneDriveOriginTooltip label={oneDriveBadgeLabel} />}
                multiline
                maw={220}
                withArrow
                position="bottom"
              >
                <span
                  className="file-sidebar-cloud-badge"
                  data-no-select
                  data-testid="file-onedrive-badge"
                  aria-label={oneDriveBadgeLabel}
                >
                  <Icon name="onedrive" size={"0.85rem"} />
                  {oneDriveUnsaved && (
                    <span className="file-sidebar-cloud-badge-dot" />
                  )}
                </span>
              </Tooltip>
            )}
            {isRightsManaged && (
              <Tooltip label={rightsManagedLabel} withArrow position="top">
                <span
                  className="file-sidebar-cloud-badge"
                  data-no-select
                  data-testid="rights-managed-badge"
                  aria-label={rightsManagedLabel}
                >
                  <Icon name="shield" size={"0.85rem"} />
                </span>
              </Tooltip>
            )}
            {isUploadedToCloud && (
              <Tooltip
                label={t(
                  "fileSidebar.fileItem.savedToServer",
                  "Saved to server",
                )}
                withArrow
                position="top"
              >
                <span className="file-sidebar-cloud-badge" data-no-select>
                  <Icon name="cloud-check" size={"0.85rem"} />
                </span>
              </Tooltip>
            )}
            <PolicyBadges policies={policies} />
          </span>
        </div>
        <div className="file-sidebar-file-actions">
          <ActionIcon
            variant="tertiary"
            size="sm"
            className="file-sidebar-eye-btn"
            onClick={(e) => {
              e.stopPropagation();
              onEyeClick(fileId, e);
            }}
            tabIndex={-1}
            aria-label={viewerLabel}
          >
            <Icon
              name="eye"
              size={"1.1rem"}
              className="file-sidebar-eye-open"
            />
            <Icon
              name="eye-off"
              size={"1.1rem"}
              className="file-sidebar-eye-closed"
            />
          </ActionIcon>
          <Menu
            position="bottom-end"
            withinPortal
            shadow="md"
            width={220}
            onChange={setMenuOpened}
          >
            <Menu.Target>
              <ActionIcon
                variant="tertiary"
                size="sm"
                className="file-sidebar-kebab-btn"
                onClick={(e) => e.stopPropagation()}
                tabIndex={-1}
                aria-label={t(
                  "fileSidebar.fileItem.moreActions",
                  "More actions",
                )}
              >
                <Icon name="ellipsis-vertical" size={"1.1rem"} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
              {/* Rows truncate long names; the menu header is where the whole
                  name (and the size the row has no space for) is readable. */}
              <Menu.Label className="file-sidebar-kebab-header">
                <span
                  className={`file-sidebar-kebab-header-name ${privateContentClassName}`}
                >
                  {name}
                </span>
                <span className="file-sidebar-kebab-header-meta">
                  {metaLine}
                </span>
              </Menu.Label>

              <FileMenuItem
                disabledReason={blockedReason(viewerLabel)}
                icon={
                  isViewedInViewer ? (
                    <Icon name="eye-off" size={16} />
                  ) : (
                    <Icon name="eye" size={16} />
                  )
                }
                onClick={(e) => onEyeClick(fileId, e)}
              >
                {viewerLabel}
              </FileMenuItem>

              {isDamaged && onRepair && (
                <FileMenuItem
                  disabledReason={blockedReason(
                    t("damagedPdf.repair", "Repair"),
                  )}
                  icon={<Icon name="wrench" size={16} />}
                  onClick={() => onRepair(fileId)}
                >
                  {t("damagedPdf.repair", "Repair")}
                </FileMenuItem>
              )}

              {onOpenInNewWindow && (
                <FileMenuItem
                  disabledReason={blockedReason(
                    t("openInNewWindow", "Open in new window"),
                  )}
                  icon={<Icon name="external-link" size={16} />}
                  onClick={() => onOpenInNewWindow(fileId)}
                >
                  {t("openInNewWindow", "Open in new window")}
                </FileMenuItem>
              )}

              <RevealInFileManagerMenuItem path={localFilePath} iconSize={16} />

              {(onDownload || onRename || onDuplicate) && <Menu.Divider />}

              {onDownload && (
                <FileMenuItem
                  disabledReason={blockedReason(terminology.download)}
                  icon={<Icon name={downloadIcon} size={16} />}
                  onClick={() => onDownload(fileId)}
                >
                  {terminology.download}
                </FileMenuItem>
              )}

              {onRename && (
                <FileMenuItem
                  disabledReason={blockedReason(
                    t("fileSidebar.fileItem.rename", "Rename"),
                    false,
                  )}
                  icon={<Icon name="file-pen" size={16} />}
                  onClick={() => onRename(fileId)}
                >
                  {t("fileSidebar.fileItem.rename", "Rename")}
                </FileMenuItem>
              )}

              {onDuplicate && (
                <FileMenuItem
                  disabledReason={blockedReason(
                    t("fileSidebar.fileItem.duplicate", "Duplicate"),
                  )}
                  icon={<Icon name="copy" size={16} />}
                  onClick={() => onDuplicate(fileId)}
                >
                  {t("fileSidebar.fileItem.duplicate", "Duplicate")}
                </FileMenuItem>
              )}

              {((canSaveToCloud && onSaveToCloud) ||
                (hasVersionHistory && onVersionHistory)) && <Menu.Divider />}

              {canSaveToCloud &&
                onSaveToCloud &&
                (() => {
                  const uploadLabel = isUploadedToCloud
                    ? t(
                        "fileSidebar.fileItem.updateOnServer",
                        "Update on server",
                      )
                    : t(
                        "fileSidebar.fileItem.uploadToServer",
                        "Upload to server",
                      );
                  return (
                    <FileMenuItem
                      disabledReason={blockedReason(uploadLabel)}
                      icon={<Icon name="cloud-upload" size={16} />}
                      onClick={() => onSaveToCloud(fileId)}
                    >
                      {uploadLabel}
                    </FileMenuItem>
                  );
                })()}

              {hasOneDriveOrigin && onSaveToOneDrive && (
                <FileMenuItem
                  disabledReason={oneDriveBlockedReason(updateInOneDriveLabel)}
                  icon={<Icon name="cloud-upload" size={16} />}
                  onClick={() => onSaveToOneDrive(fileId)}
                  testId="file-save-onedrive"
                >
                  <span className="file-sidebar-kebab-item-stack">
                    <span>{updateInOneDriveLabel}</span>
                    {oneDriveName && oneDriveName !== name && (
                      <span
                        className="file-sidebar-kebab-item-detail"
                        data-testid="file-save-onedrive-target"
                      >
                        {t("oneDriveSave.replaces", "Replaces {{name}}", {
                          name: oneDriveName,
                        })}
                      </span>
                    )}
                  </span>
                </FileMenuItem>
              )}
              {hasOneDriveOrigin && onSaveCopyToOneDrive && (
                <FileMenuItem
                  disabledReason={oneDriveBlockedReason(
                    saveCopyToOneDriveLabel,
                  )}
                  icon={<Icon name="copy-plus" size={16} />}
                  onClick={() => onSaveCopyToOneDrive(fileId)}
                  testId="file-save-onedrive-copy"
                >
                  {saveCopyToOneDriveLabel}
                </FileMenuItem>
              )}
              {onSaveToOneDriveFolder && (
                <FileMenuItem
                  disabledReason={oneDriveBlockedReason(
                    saveToOneDriveFolderLabel,
                  )}
                  icon={<Icon name="folder-up" size={16} />}
                  onClick={() => onSaveToOneDriveFolder(fileId)}
                  testId="file-save-onedrive-folder"
                >
                  {saveToOneDriveFolderLabel}
                </FileMenuItem>
              )}
              {hasOneDriveOrigin && onOpenInOneDrive && (
                <FileMenuItem
                  icon={<Icon name="external-link" size={16} />}
                  onClick={() => onOpenInOneDrive(fileId)}
                  testId="file-open-onedrive"
                >
                  {t("oneDriveSave.open", "Open in OneDrive")}
                </FileMenuItem>
              )}

              {hasVersionHistory && onVersionHistory && (
                <FileMenuItem
                  disabledReason={blockedReason(
                    t("fileSidebar.fileItem.versionHistory", "Version history"),
                    false,
                  )}
                  icon={<Icon name="rotate-ccw-clock" size={16} />}
                  onClick={() => onVersionHistory(fileId)}
                >
                  {t("fileSidebar.fileItem.versionHistory", "Version history")}
                </FileMenuItem>
              )}

              {onDelete && (
                <>
                  <Menu.Divider />
                  <FileMenuItem
                    disabledReason={blockedReason(
                      t("fileSidebar.fileItem.delete", "Delete"),
                      false,
                    )}
                    color="red"
                    icon={<Icon name="trash" size={16} />}
                    onClick={() => onDelete(fileId)}
                  >
                    {t("fileSidebar.fileItem.delete", "Delete")}
                  </FileMenuItem>
                </>
              )}
            </Menu.Dropdown>
          </Menu>
        </div>
      </div>

      {useRasterThumb &&
        thumbPos &&
        resolvedThumbnail &&
        createPortal(
          <div
            className={`file-sidebar-thumb-tooltip ${privateContentClassName}`}
            style={{ top: thumbPos.top, left: thumbPos.left }}
          >
            <img
              src={resolvedThumbnail}
              alt=""
              className="file-sidebar-thumb-img"
            />
          </div>,
          document.body,
        )}
    </>
  );
});
