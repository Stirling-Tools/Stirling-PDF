import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from "@tanstack/react-virtual";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { SelectByNumberPopover } from "@editor/components/pageTracks/SelectByNumberPopover";
import { TrackNameField } from "@editor/components/pageTracks/TrackNameField";
import { FileId } from "@editor/types/file";
import { type PageCrop, Track } from "@editor/components/pageTracks/types";
import type { SeenCrop } from "@editor/components/pageTracks/pageCrop";
import { TrackThumbnailStore } from "@editor/components/pageTracks/hooks/useTrackThumbnails";
import { PageClickModifiers } from "@editor/components/pageTracks/hooks/useTrackSelection";
import TrackPageTile from "@editor/components/pageTracks/TrackPageTile";
import TrackPageViewModal from "@editor/components/pageTracks/TrackPageViewModal";
import {
  TRACK_GEOMETRY,
  rootFontSizePx,
} from "@editor/components/pageTracks/constants";
import {
  columnsThatFit,
  controlZoomAt,
} from "@editor/components/pageTracks/columnZoom";
import styles from "@editor/components/pageTracks/PageTracks.module.css";

export const trackDroppableId = (fileId: FileId) => `track:${fileId}`;
/** Whole-track drop zone, used when a track header is being dragged. */
export const trackZoneId = (fileId: FileId) => `zone:${fileId}`;
export const trackHandleId = (fileId: FileId) => `trackhandle:${fileId}`;

export interface DropHint {
  fileId: FileId;
  /** Insert before this page, or append to the track when null. */
  beforePageId: string | null;
}

interface GapActionsProps {
  /** The page after the gap; null for the gap after the last one. */
  beforePageId: string | null;
  /** 1-based position of the page after the gap; one past the end for the last gap. */
  beforePosition: number;
  onSplit: (startPageId: string) => void;
  onInsert: (beforePageId: string | null) => void;
}

/** The gap's buttons, apart from the gap so that one which only moves does not render them again. */
const GapActions = React.memo(function GapActions({
  beforePageId,
  beforePosition,
  onSplit,
  onInsert,
}: GapActionsProps) {
  const { t } = useTranslation();
  const splitLabel = t("pageTracks.splitHere", "Split here");
  const insertLabel = t("pageTracks.insertBlank", "Insert blank page");
  return (
    <>
      <Tooltip content={insertLabel} position="top">
        <button
          type="button"
          className={styles.gapAction}
          aria-label={insertLabel}
          data-insert-before={beforePosition}
          onClick={() => onInsert(beforePageId)}
        >
          <Icon name="plus" size="1em" />
        </button>
      </Tooltip>
      {beforePageId !== null && beforePosition > 1 && (
        <Tooltip content={splitLabel} position="top">
          <button
            type="button"
            className={styles.gapAction}
            aria-label={splitLabel}
            data-split-before={beforePosition}
            onClick={() => onSplit(beforePageId)}
          >
            <Icon name="scissors" size="1em" />
          </button>
        </Tooltip>
      )}
    </>
  );
});

/**
 * The controls in the gap before a page, or after the last one. The gaps at
 * either end of a track only insert: there is nothing there to split.
 */
function GapHandle({
  left,
  top,
  width,
  ...actions
}: GapActionsProps & {
  /** laneInner x of the gap centre. */
  left: number;
  /** laneInner y of the page's top. */
  top: number;
  width: number;
}) {
  // Hidden until hovered, so they can follow the pages (see TileContent).
  const showActions = useDeferredValue(true, false);
  return (
    <div
      className={styles.gapHandle}
      style={{ left, top, width, height: "var(--pt-tile-h)" }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {showActions && <GapActions {...actions} />}
    </div>
  );
}

export interface TrackRowProps {
  track: Track;
  name: string;
  /** True for a split track not yet backed by a saved file. */
  isNew: boolean;
  versionNumber: number | undefined;
  selectedIds: Set<string>;
  draggingIds: Set<string>;
  dropHint: DropHint | null;
  /** Pages wrap onto multiple rows instead of one horizontally scrolling row. */
  wrap: boolean;
  /** Scales the page tiles (and their gaps) without resizing the rest of the UI. */
  zoom: number;
  /** Pages per row in wrap mode; null for as many as fit. */
  columns: number | null;
  /** A page whose tile stays rendered wherever it lies, so a zoom can find it after the pages reflow and scroll back to it. */
  zoomAnchorPageId: string | null;
  /** The scrolling container wrap-mode rows are virtualised against. */
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  /** Bumped by the parent when the stacked track heights change, forcing this
   *  lane to re-measure its offset within the scroller. */
  layoutVersion: number;
  /** This track's header is the one being dragged. */
  trackDragging: boolean;
  changed: boolean;
  thumbnails: TrackThumbnailStore;
  onSelectPage: (
    fileId: FileId,
    pageId: string,
    modifiers: PageClickModifiers,
  ) => void;
  onSelectTrack: (fileId: FileId) => void;
  /** Selects these 1-based pages of the track, replacing its selection. */
  onSelectNumbers: (fileId: FileId, pageNumbers: number[]) => void;
  onOpenInViewer: (fileId: FileId) => void;
  /** Rejects with a user-facing message when the rename fails. */
  onRename: (track: Track, name: string) => Promise<void>;
  /** Called when the click landed on empty lane surface, not on a page. */
  onClearSelection: () => void;
  /** Split this track so `startPageId` begins a new track. */
  onSplit: (fileId: FileId, startPageId: string) => void;
  /** Insert a blank page before `beforePageId`, or at the end when null. */
  onInsertBlank: (fileId: FileId, beforePageId: string | null) => void;
  onRotate: (pageIds: string[], delta: number) => void;
  onDelete: (pageIds: string[]) => void;
  onDuplicate: (pageIds: string[]) => void;
  /** Sets a page's crop, as seen on screen, or clears it with null. A selected page's goes to the whole selection. */
  onCrop: (pageId: string, crop: SeenCrop | null) => void;
  /** Sets the crop of just this page, in its unrotated frame, or clears it with null. */
  onCropOnly: (pageId: string, crop: PageCrop | null) => void;
  onShiftPage: (pageId: string, by: -1 | 1) => void;
  /** Asks to close the file; the parent confirms before anything closes. */
  onClose: (fileId: FileId) => void;
}

function TrackRowImpl({
  track,
  name,
  versionNumber,
  selectedIds,
  draggingIds,
  dropHint,
  wrap,
  zoom,
  columns: chosenColumns,
  zoomAnchorPageId,
  scrollerRef,
  layoutVersion,
  isNew,
  trackDragging,
  changed,
  thumbnails,
  onSelectPage,
  onSelectTrack,
  onSelectNumbers,
  onOpenInViewer,
  onRename,
  onClearSelection,
  onSplit,
  onInsertBlank,
  onRotate,
  onDelete,
  onDuplicate,
  onCrop,
  onCropOnly,
  onShiftPage,
  onClose,
}: TrackRowProps) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({
    id: trackDroppableId(track.fileId),
    data: { type: "track", fileId: track.fileId },
  });

  // Reordering tracks: the header is the handle, the whole section the target.
  // Only the pointer listeners are applied, deliberately NOT dnd-kit's ARIA
  // attributes: those would make the header a role="button" whose accessible
  // name is everything inside it, with the real controls nested inside.
  const { listeners: handleListeners, setNodeRef: setHandleRef } = useDraggable(
    {
      id: trackHandleId(track.fileId),
      data: { type: "trackHandle", fileId: track.fileId },
    },
  );
  const { setNodeRef: setZoneRef } = useDroppable({
    id: trackZoneId(track.fileId),
    data: { type: "zone", fileId: track.fileId },
  });

  // A lane can hold hundreds of pages. Mounting them all is what made a single
  // click cost ~700ms and a drag ~300ms per pointer move: every tile is a
  // dnd-kit draggable AND droppable, so the whole set gets re-registered on
  // each render, re-measured on drag start and hit-tested on every move.
  const laneRef = useRef<HTMLDivElement | null>(null);
  const laneInnerRef = useRef<HTMLDivElement | null>(null);
  // Collapsed hides the lane, leaving just the header. Local (not lifted) so it
  // survives track reorder via the row's fileId key; a save remounts the row,
  // which reasonably reopens it.
  const [collapsed, setCollapsed] = useState(false);
  // Which page (by id) the view modal is showing, or null when closed. Kept by
  // id, not index, so an edit that reorders pages doesn't jump the preview.
  const [viewPageId, setViewPageId] = useState<string | null>(null);
  // Zoom scales the tile dimensions (and gaps) only; everything derived here,
  // and the CSS vars the tiles read, moves with it so the geometry and the
  // virtualiser stay in agreement at any zoom.
  const geometry = useMemo(() => {
    const px = rootFontSizePx();
    const tileWidthRem = TRACK_GEOMETRY.tileWidthRem * zoom;
    const tileHeightRem = TRACK_GEOMETRY.tileCanvasHeightRem * zoom;
    const controlZoom = controlZoomAt(zoom);
    const tileFooterRem = TRACK_GEOMETRY.tileFooterHeightRem * controlZoom;
    const gapRem = TRACK_GEOMETRY.gapRem * controlZoom;
    return {
      gapPx: gapRem * px,
      lanePadPx: TRACK_GEOMETRY.lanePaddingXRem * px,
      tileWidthPx: tileWidthRem * px,
      // Distance between the left edges of adjacent tiles (tile + gap).
      colStride: (tileWidthRem + gapRem) * px,
      // Distance between the top edges of adjacent wrapped rows.
      rowStride: (tileHeightRem + tileFooterRem + gapRem) * px,
      cssVars: {
        "--pt-zoom": `${zoom}`,
        "--pt-control-zoom": `${controlZoom}`,
        "--pt-tile-w": `${tileWidthRem}rem`,
        "--pt-tile-h": `${tileHeightRem}rem`,
        "--pt-tile-footer-h": `${tileFooterRem}rem`,
        "--pt-lane-pad-x": `${TRACK_GEOMETRY.lanePaddingXRem}rem`,
        "--pt-gap": `${gapRem}rem`,
      } as React.CSSProperties,
    };
  }, [zoom]);

  const pageCount = track.pages.length;

  // Unless zoomed, wrap mode packs as many whole tiles as the lane's content
  // width allows.
  const [laneWidth, setLaneWidth] = useState(0);
  // Seed the width synchronously before the first wrap paint so the column
  // count is right immediately; the observer keeps it current on resize.
  // Re-runs when the lane remounts on expand so the width is right again
  // straight away.
  useLayoutEffect(() => {
    const element = laneRef.current;
    if (!element) return;
    const padding = 2 * geometry.lanePadPx;
    setLaneWidth(Math.max(0, element.clientWidth - padding));
  }, [wrap, collapsed, geometry.lanePadPx]);
  // Keyed on `collapsed` so the observer follows the lane element as it
  // unmounts (collapse) and remounts (expand).
  useEffect(() => {
    const element = laneRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      setLaneWidth(entries[0]?.contentRect.width ?? 0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [collapsed]);

  const columns = useMemo(() => {
    if (!wrap) return 1;
    if (chosenColumns !== null) return chosenColumns;
    if (laneWidth <= 0) return 1;
    return columnsThatFit(laneWidth, geometry.tileWidthPx, geometry.gapPx);
  }, [wrap, chosenColumns, laneWidth, geometry.tileWidthPx, geometry.gapPx]);

  const rowCount = wrap ? Math.ceil(pageCount / columns) : pageCount;

  // Spread the spare width so a wrapped row fills the lane edge to edge instead
  // of bunching left. The stride is per-column (not per-row), so a short last
  // row still lines its tiles up under the columns above it.
  // A single column can be narrower than the lane: it sits in the middle
  // rather than against the left edge.
  const wrapIndent =
    wrap && columns === 1
      ? Math.max(0, (laneWidth - geometry.tileWidthPx) / 2)
      : 0;

  const wrapColStride = useMemo(() => {
    if (!wrap || columns <= 1) return geometry.colStride;
    const gap = (laneWidth - columns * geometry.tileWidthPx) / (columns - 1);
    return geometry.tileWidthPx + Math.max(geometry.gapPx, gap);
  }, [
    wrap,
    columns,
    laneWidth,
    geometry.tileWidthPx,
    geometry.gapPx,
    geometry.colStride,
  ]);

  // Wrap-mode rows are virtualised against the shared outer scroller, so each
  // lane needs the offset of its content within that scroller's scroll height.
  // One track above growing or shrinking shifts this, which is why the parent
  // bumps layoutVersion on any height change.
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    if (!wrap) {
      setScrollMargin((prev) => (prev === 0 ? prev : 0));
      return;
    }
    const inner = laneInnerRef.current;
    const scroller = scrollerRef.current;
    if (!inner || !scroller) return;
    const margin =
      inner.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop;
    setScrollMargin((prev) => (Math.abs(prev - margin) > 0.5 ? margin : prev));
  }, [
    wrap,
    collapsed,
    layoutVersion,
    columns,
    rowCount,
    pageCount,
    scrollerRef,
  ]);

  const anchorIndex =
    zoomAnchorPageId == null
      ? -1
      : track.pages.findIndex((page) => page.id === zoomAnchorPageId);
  // -1 when absent, which a row division keeps at -1.
  const anchorItem = wrap ? Math.floor(anchorIndex / columns) : anchorIndex;
  const rangeExtractor = useCallback(
    (range: Range) => {
      const items = defaultRangeExtractor(range);
      if (anchorItem < 0 || items.includes(anchorItem)) return items;
      return [...items, anchorItem].sort((a, b) => a - b);
    },
    [anchorItem],
  );

  const itemSize = wrap ? geometry.rowStride : geometry.colStride;
  // The virtualiser lays its items out again when this changes identity, which
  // it has to when their size does: `estimateSize` alone goes unnoticed.
  const getItemKey = useMemo(() => {
    void itemSize;
    return (index: number) => index;
  }, [itemSize]);

  const virtualizer = useVirtualizer({
    getItemKey,
    count: wrap ? rowCount : pageCount,
    rangeExtractor,
    horizontal: !wrap,
    getScrollElement: () => (wrap ? scrollerRef.current : laneRef.current),
    estimateSize: () => itemSize,
    overscan: wrap ? 3 : TRACK_GEOMETRY.overscan,
    scrollMargin: wrap ? scrollMargin : 0,
  });

  const setLaneRef = useCallback(
    (element: HTMLDivElement | null) => {
      laneRef.current = element;
      setNodeRef(element);
    },
    [setNodeRef],
  );

  const selectedInTrack = useMemo(
    () =>
      track.pages
        .filter((page) => selectedIds.has(page.id))
        .map((page) => page.id),
    [track.pages, selectedIds],
  );

  const allSelectedInTrack =
    track.pages.length > 0 && selectedInTrack.length === track.pages.length;
  const selectAllLabel = allSelectedInTrack
    ? t("workbenchBar.deselectAll", "Deselect All")
    : t("workbenchBar.selectAll", "Select All");

  const numberedPages = useMemo(
    () =>
      track.pages.map((page, index) => ({
        id: page.id,
        pageNumber: index + 1,
      })),
    [track.pages],
  );
  const handleSelectNumbers = useCallback(
    (pageNumbers: number[]) => onSelectNumbers(track.fileId, pageNumbers),
    [onSelectNumbers, track.fileId],
  );

  const handleSelectTrack = useCallback(
    () => onSelectTrack(track.fileId),
    [onSelectTrack, track.fileId],
  );

  const handleSplitPage = useCallback(
    (startPageId: string) => onSplit(track.fileId, startPageId),
    [onSplit, track.fileId],
  );
  const handleInsertBlank = useCallback(
    (beforePageId: string | null) => onInsertBlank(track.fileId, beforePageId),
    [onInsertBlank, track.fileId],
  );

  const hintActive = dropHint?.fileId === track.fileId;
  const collapseLabel = collapsed
    ? t("pageTracks.track.expand", "Expand")
    : t("pageTracks.track.collapse", "Collapse");

  const handleViewPage = useCallback((pageId: string) => {
    setViewPageId(pageId);
  }, []);
  // -1 once the shown page has been deleted, which closes the modal.
  const viewIndex =
    viewPageId == null ? -1 : track.pages.findIndex((p) => p.id === viewPageId);

  return (
    <section
      ref={setZoneRef}
      style={geometry.cssVars}
      className={[
        styles.track,
        isOver ? styles.trackDropActive : "",
        trackDragging ? styles.trackDragging : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-track-file-id={track.fileId}
      data-changed={changed}
      aria-label={name}
    >
      <header
        ref={setHandleRef}
        className={styles.trackHeader}
        {...handleListeners}
      >
        <Tooltip position="bottom" content={collapseLabel}>
          <ActionIcon
            className={styles.trackCollapse}
            variant="quiet"
            size="sm"
            aria-label={collapseLabel}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? (
              <Icon name="chevron-right" size="1.25rem" />
            ) : (
              <Icon name="chevron-down" size="1.25rem" />
            )}
          </ActionIcon>
        </Tooltip>
        <TrackNameField
          name={name}
          onRename={(nextName) => onRename(track, nextName)}
        />
        <span className={styles.trackMeta}>
          {[
            versionNumber != null && versionNumber > 1
              ? `v${versionNumber}`
              : null,
            t("pageTracks.pageCount", "{{count}} pages", {
              count: track.pages.length,
            }),
            changed ? t("pageTracks.edited", "edited") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <Tooltip
          position="bottom"
          content={t("openInViewer", "Open in Viewer")}
        >
          <ActionIcon
            className={styles.trackLeadAction}
            variant="quiet"
            size="sm"
            aria-label={t("openInViewer", "Open in Viewer")}
            // An emptied track has nothing to show; a split has no file until
            // it is saved.
            disabled={track.pages.length === 0 || isNew}
            onClick={() => onOpenInViewer(track.fileId)}
          >
            <Icon name="eye" size="1rem" />
          </ActionIcon>
        </Tooltip>

        <div className={styles.trackActions}>
          <Tooltip position="bottom" content={selectAllLabel}>
            <ActionIcon
              variant="quiet"
              size="sm"
              aria-label={selectAllLabel}
              disabled={track.pages.length === 0}
              onClick={handleSelectTrack}
            >
              <Icon name="select-all" size="1rem" />
            </ActionIcon>
          </Tooltip>
          <SelectByNumberPopover
            label={t("workbenchBar.selectByNumber", "Select by Page Numbers")}
            iconSize="1rem"
            actionSize="sm"
            pages={numberedPages}
            maxPages={track.pages.length}
            selectedPageIds={selectedInTrack}
            onSelect={handleSelectNumbers}
          />
          <Tooltip
            position="bottom"
            content={t("pageTracks.track.close", "Close file")}
          >
            <ActionIcon
              variant="quiet"
              size="sm"
              accent="danger"
              aria-label={t("pageTracks.track.close", "Close file")}
              disabled={isNew}
              onClick={() => onClose(track.fileId)}
            >
              <Icon name="x" size="1rem" />
            </ActionIcon>
          </Tooltip>
        </div>
      </header>

      {!collapsed && (
        <div
          ref={setLaneRef}
          data-track-lane={track.fileId}
          className={[
            styles.lane,
            wrap ? styles.laneWrap : "",
            track.pages.length === 0 ? styles.laneEmpty : "",
          ]
            .filter(Boolean)
            .join(" ")}
          // Only a click on the lane itself, never one that bubbled up from a
          // page: clicking a tile would otherwise select it and immediately
          // clear it again.
          onClick={(event) => {
            if (event.target === event.currentTarget) onClearSelection();
          }}
        >
          {track.pages.length === 0 && (
            <span className={styles.laneHint}>
              {t(
                "pageTracks.emptyTrack",
                "No pages left. Drag pages here, or save to close this file.",
              )}
            </span>
          )}
          {pageCount > 0 && (
            <div
              ref={laneInnerRef}
              className={styles.laneInner}
              style={
                {
                  "--pt-col-gap": `${wrapColStride - geometry.tileWidthPx}px`,
                  "--pt-lane-w": `${wrap ? laneWidth : virtualizer.getTotalSize()}px`,
                  width: wrap ? "100%" : virtualizer.getTotalSize(),
                  height: wrap ? virtualizer.getTotalSize() : undefined,
                } as React.CSSProperties
              }
            >
              {virtualizer.getVirtualItems().flatMap((item) => {
                // Single row: each virtual item is a page, placed along the lane.
                if (!wrap) {
                  const page = track.pages[item.index];
                  if (!page) return null;
                  return (
                    <React.Fragment key={page.id}>
                      <TrackPageTile
                        page={page}
                        trackFileId={track.fileId}
                        position={item.index + 1}
                        isLast={item.index === pageCount - 1}
                        offsetX={item.start}
                        offsetY={0}
                        selected={selectedIds.has(page.id)}
                        dragging={draggingIds.has(page.id)}
                        dropBefore={
                          hintActive && dropHint?.beforePageId === page.id
                        }
                        dropAfterLast={
                          hintActive &&
                          dropHint?.beforePageId == null &&
                          item.index === pageCount - 1
                        }
                        thumbnails={thumbnails}
                        onSelect={onSelectPage}
                        onViewPage={handleViewPage}
                        onRotate={onRotate}
                        onDelete={onDelete}
                        onDuplicate={onDuplicate}
                        onCrop={onCrop}
                        onShift={onShiftPage}
                      />
                      <GapHandle
                        left={
                          item.index > 0
                            ? item.start - geometry.gapPx / 2
                            : -geometry.lanePadPx / 2
                        }
                        top={0}
                        width={
                          item.index > 0 ? geometry.gapPx : geometry.lanePadPx
                        }
                        beforePosition={item.index + 1}
                        beforePageId={page.id}
                        onSplit={handleSplitPage}
                        onInsert={handleInsertBlank}
                      />
                      {item.index === pageCount - 1 && (
                        <GapHandle
                          left={
                            item.start +
                            geometry.tileWidthPx +
                            geometry.gapPx / 2
                          }
                          top={0}
                          width={geometry.gapPx}
                          beforePosition={pageCount + 1}
                          beforePageId={null}
                          onSplit={handleSplitPage}
                          onInsert={handleInsertBlank}
                        />
                      )}
                    </React.Fragment>
                  );
                }
                // Wrap: each virtual item is a row of up to `columns` pages.
                // Flattened, so a page keeps its tile when it changes rows.
                const rowTop = item.start - scrollMargin;
                const rowStartIndex = item.index * columns;
                const gapBefore = wrapColStride - geometry.tileWidthPx;
                return Array.from({ length: columns }, (_unused, col) => {
                  const pageIndex = rowStartIndex + col;
                  const page = track.pages[pageIndex];
                  if (!page) return null;
                  return (
                    <React.Fragment key={page.id}>
                      <TrackPageTile
                        page={page}
                        trackFileId={track.fileId}
                        position={pageIndex + 1}
                        isLast={pageIndex === pageCount - 1}
                        offsetX={wrapIndent + col * wrapColStride}
                        offsetY={rowTop}
                        selected={selectedIds.has(page.id)}
                        dragging={draggingIds.has(page.id)}
                        dropBefore={
                          hintActive && dropHint?.beforePageId === page.id
                        }
                        dropAfterLast={
                          hintActive &&
                          dropHint?.beforePageId == null &&
                          pageIndex === pageCount - 1
                        }
                        thumbnails={thumbnails}
                        onSelect={onSelectPage}
                        onViewPage={handleViewPage}
                        onRotate={onRotate}
                        onDelete={onDelete}
                        onDuplicate={onDuplicate}
                        onCrop={onCrop}
                        onShift={onShiftPage}
                      />
                      <GapHandle
                        left={
                          wrapIndent +
                          (col > 0
                            ? col * wrapColStride - gapBefore / 2
                            : -geometry.lanePadPx / 2)
                        }
                        top={rowTop}
                        width={col > 0 ? gapBefore : geometry.lanePadPx}
                        beforePosition={pageIndex + 1}
                        beforePageId={page.id}
                        onSplit={handleSplitPage}
                        onInsert={handleInsertBlank}
                      />
                      {pageIndex === pageCount - 1 && (
                        <GapHandle
                          // In the last column the only room is the lane's padding.
                          left={
                            wrapIndent +
                            col * wrapColStride +
                            geometry.tileWidthPx +
                            (col < columns - 1
                              ? gapBefore
                              : geometry.lanePadPx) /
                              2
                          }
                          top={rowTop}
                          width={
                            col < columns - 1 ? gapBefore : geometry.lanePadPx
                          }
                          beforePosition={pageCount + 1}
                          beforePageId={null}
                          onSplit={handleSplitPage}
                          onInsert={handleInsertBlank}
                        />
                      )}
                    </React.Fragment>
                  );
                });
              })}
            </div>
          )}
        </div>
      )}

      {viewIndex >= 0 && (
        // The modal portals to the body but is a React child of this section,
        // so its events would bubble through the React tree to the lane/tiles.
        // Contain them so a backdrop click can't clear or change the selection.
        <div
          style={{ display: "contents" }}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <TrackPageViewModal
            pages={track.pages}
            index={viewIndex}
            onIndexChange={(next) =>
              setViewPageId(track.pages[next]?.id ?? null)
            }
            thumbnails={thumbnails}
            onCrop={onCropOnly}
            onClose={() => setViewPageId(null)}
          />
        </div>
      )}
    </section>
  );
}

export const TrackRow = React.memo(TrackRowImpl);
export default TrackRow;
