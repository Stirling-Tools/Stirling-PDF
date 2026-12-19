import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Center, Loader, LoadingOverlay, Stack, Text } from "@mantine/core";
import {
  ClientRect,
  CollisionDetection,
  DndContext,
  DragEndEvent,
  DragMoveEvent,
  DragOverlay,
  DragStartEvent,
  MeasuringConfiguration,
  PointerSensor,
  closestCenter,
  getClientRect,
  pointerWithin,
  rectIntersection,
  useDndContext,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useFileActions, useFileState } from "@editor/contexts/FileContext";
import {
  useNavigationActions,
  useNavigationGuard,
} from "@editor/contexts/NavigationContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import { useWheelZoom } from "@editor/hooks/useWheelZoom";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { truncateCenter } from "@editor/utils/textUtils";
import { FileId } from "@editor/types/file";
import {
  WorkbenchExportFile,
  WorkbenchExportOptions,
} from "@editor/types/workbenchBar";
import { useWorkbenchViewFileActions } from "@editor/hooks/useWorkbenchViewFileActions";
import { CloseFilesConfirmModal } from "@editor/components/shared/CloseFilesConfirmModal";
import { alert } from "@editor/components/toast";
import { downloadFileWithPolicy } from "@editor/services/exportWithPolicy";
import {
  PolicyBlockedError,
  assertFilesNotBlocked,
} from "@editor/services/policyFileGuard";
import {
  SelectedPagesLayout,
  buildSelectedPagesFiles,
  buildTrackFile,
  policyIdsForPages,
  policyIdsForTracks,
} from "@editor/components/pageTracks/buildTrackFile";
import {
  movePages,
  resolveAnchor,
  tracksEntangledWith,
  withoutPages,
} from "@editor/components/pageTracks/trackWorkspaceReducer";
import { useTrackWorkspace } from "@editor/components/pageTracks/hooks/useTrackWorkspace";
import { useTrackSelection } from "@editor/components/pageTracks/hooks/useTrackSelection";
import { useTrackThumbnails } from "@editor/components/pageTracks/hooks/useTrackThumbnails";
import { useTrackSave } from "@editor/components/pageTracks/hooks/useTrackSave";
import { usePageTracksShortcuts } from "@editor/components/pageTracks/hooks/usePageTracksShortcuts";
import { usePageTracksWorkbenchBarButtons } from "@editor/components/pageTracks/hooks/usePageTracksWorkbenchBarButtons";
import { Track, totalPageCount } from "@editor/components/pageTracks/types";
import { opensAsTrack } from "@editor/components/pageTracks/trackFileKind";
import TrackRow from "@editor/components/pageTracks/TrackRow";
import { PageDragPreview } from "@editor/components/pageTracks/PageDragPreview";
import { DisabledFileTrack } from "@editor/components/pageTracks/DisabledFileTrack";
import { renameStoredFile } from "@editor/services/renameStoredFile";
import styles from "@editor/components/pageTracks/PageTracks.module.css";

const PAGE_PREFIX = "page:";
const TRACK_PREFIX = "track:";
const ZONE_PREFIX = "zone:";
const HANDLE_PREFIX = "trackhandle:";

// A short distance keeps plain clicks (select) from starting a drag. dnd-kit
// memoises the sensor on this object, so a fresh one per render would hand
// every tile new listeners.
const POINTER_OPTIONS = { activationConstraint: { distance: 6 } };

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3.0;
const ZOOM_STEP = 0.1;
// Rounded each step so repeated +/- 0.1 doesn't drift off the bounds.
const clampZoom = (value: number): number =>
  Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value)) * 10) / 10;

/**
 * Droppables nest (zone > lane > page), so the hit has to be picked by what is
 * being dragged: a track header only ever lands on a whole track, while a page
 * prefers the tile under the pointer and falls back to the track around it.
 */
const collisionDetection: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  const first = (prefix: string) =>
    within.find((c) => String(c.id).startsWith(prefix));

  if (args.active.data.current?.type === "trackHandle") {
    const zone = first(ZONE_PREFIX);
    if (zone) return [zone];
    // In the gap between tracks (or past either end) no zone is under the
    // pointer, so fall back to the nearest track by centre: resolveTrackHint
    // then reads the pointer's side of it to insert before or after.
    const zones = args.droppableContainers.filter((c) =>
      String(c.id).startsWith(ZONE_PREFIX),
    );
    return closestCenter({ ...args, droppableContainers: zones });
  }

  const page = first(PAGE_PREFIX);
  if (page) return [page];
  const lane = first(TRACK_PREFIX);
  if (lane) return [lane];
  const zone = first(ZONE_PREFIX);
  if (zone) return [zone];
  return rectIntersection(args);
};

interface DropHint {
  fileId: FileId;
  /** Insert before this page, or append to the track when null. */
  beforePageId: string | null;
}

const sameHint = (a: DropHint | null, b: DropHint | null): boolean =>
  a === b ||
  (a != null &&
    b != null &&
    a.fileId === b.fileId &&
    a.beforePageId === b.beforePageId);

/**
 * The pointer x dnd-kit is itself working from: the activator's position plus
 * the drag delta. Using this rather than a live pointermove listener keeps the
 * side-of-tile decision consistent with the reported collision.
 */
function alertExportFailure(error: unknown, t: TFunction) {
  if (error instanceof PolicyBlockedError) {
    alert({
      alertType: "warning",
      title: t("policy.recoveryTitle"),
      body: t("policy.recoveryBody"),
    });
    return;
  }
  console.error("[PageTracks] export failed", error);
  alert({
    alertType: "error",
    title: t("pageTracks.exportFailed.title", "Couldn't download"),
    body: t(
      "pageTracks.exportFailed.body",
      "The edited files couldn't be prepared. Try again.",
    ),
  });
}

function pointerYOf(event: DragMoveEvent | DragEndEvent): number {
  const activator = event.activatorEvent;
  const originY =
    activator instanceof MouseEvent
      ? activator.clientY
      : activator instanceof TouchEvent && activator.touches.length > 0
        ? activator.touches[0].clientY
        : 0;
  return originY + event.delta.y;
}

function pointerXOf(event: DragMoveEvent | DragEndEvent): number {
  const activator = event.activatorEvent;
  const originX =
    activator instanceof MouseEvent
      ? activator.clientX
      : activator instanceof TouchEvent && activator.touches.length > 0
        ? activator.touches[0].clientX
        : 0;
  return originX + event.delta.x;
}

/**
 * The droppable under the pointer. dnd-kit sets event.over in an effect after
 * the move that changed it, so over can still name the previous target, while
 * the collisions belong to this very position.
 */
function hitOf(event: DragMoveEvent | DragEndEvent): string | null {
  const hit = event.collisions?.[0]?.id;
  return hit == null ? null : String(hit);
}

/**
 * dnd-kit measures the drop targets when a drag starts, but the live preview
 * moves the tiles while it runs. Without a fresh measurement each time the
 * shown order changes, a hit lands on whichever page sat there at drag start.
 */
function RemeasureDropTargets({ layout }: { layout: unknown }) {
  const { measureDroppableContainers } = useDndContext();
  useLayoutEffect(() => {
    measureDroppableContainers([]);
  }, [layout, measureDroppableContainers]);
  return null;
}

export default function PageTracks() {
  const { t } = useTranslation();
  const { state: fileState, selectors: fileSelectors } = useFileState();
  const { actions: fileActions } = useFileActions();
  const {
    state,
    dispatch,
    pendingFileIds,
    unsupportedFileIds,
    hasEditableFiles,
    changedFileIds,
    isDirty,
    canUndo,
    canRedo,
  } = useTrackWorkspace();
  const workspace = state.present;

  const selection = useTrackSelection(workspace);
  const thumbnails = useTrackThumbnails();
  const { actions: navActions } = useNavigationActions();
  const { setActiveFileId } = useViewer();

  // The file the user asked to view, held across a save: committing gives it a
  // new id, and the viewer drops an active file that has left the workbench.
  const viewTargetRef = useRef<FileId | null>(null);
  const handleVersioned = useCallback(
    (previousId: FileId, nextId: FileId) => {
      if (viewTargetRef.current !== previousId) return;
      viewTargetRef.current = nextId;
      setActiveFileId(nextId);
    },
    [setActiveFileId],
  );

  // A saved split's new file is appended to the open-file list; this moves it
  // back beside its source once it has landed in file state (see the effect).
  const [pendingSplitPlacements, setPendingSplitPlacements] = useState<
    { fileId: FileId; afterFileId: FileId | null }[]
  >([]);

  const { saving, progress, save } = useTrackSave(workspace, changedFileIds, {
    onVersioned: handleVersioned,
    onMaterialized: ({ dropTrackIds, order, placements }) => {
      dispatch({ type: "reconcileAfterSave", dropTrackIds, order });
      if (placements.length > 0) setPendingSplitPlacements(placements);
    },
  });

  useEffect(() => {
    if (pendingSplitPlacements.length === 0) return;
    const byId = fileState.files.byId;
    // Wait until every new split file is actually in the list before moving it.
    if (!pendingSplitPlacements.every((p) => byId[p.fileId])) return;

    let order = fileState.files.ids;
    for (const { fileId, afterFileId } of pendingSplitPlacements) {
      const without = order.filter((id) => id !== fileId);
      const at = afterFileId == null ? -1 : without.indexOf(afterFileId);
      order =
        at === -1
          ? [...without, fileId]
          : [...without.slice(0, at + 1), fileId, ...without.slice(at + 1)];
    }
    setPendingSplitPlacements([]);
    if (!order.every((id, i) => fileState.files.ids[i] === id))
      fileActions.reorderFiles(order);
  }, [pendingSplitPlacements, fileState.files, fileActions]);

  /**
   * Opens one track's file in the Viewer. Routed through setWorkbench so the
   * unsaved-changes prompt still fires: viewing a file whose pending edits
   * haven't been written would show stale pages.
   */
  const openInViewer = useCallback(
    (fileId: FileId) => {
      viewTargetRef.current = fileId;
      setActiveFileId(fileId);
      navActions.setWorkbench("viewer");
    },
    [navActions, setActiveFileId],
  );

  const [draggingIds, setDraggingIds] = useState<Set<string>>(
    () => new Set<string>(),
  );
  // The page the pointer picked up, which the drag preview shows.
  const [grabbedPageId, setGrabbedPageId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  // The drag offset the last page move resolved, and its target. dropHint
  // holds the same target but reaches the handlers only a render later.
  const lastMove = useRef<{
    delta: DragMoveEvent["delta"];
    hint: DropHint | null;
  }>({ delta: { x: 0, y: 0 }, hint: null });
  const [draggingTrack, setDraggingTrack] = useState<FileId | null>(null);
  // undefined = no target, null = append to the end.
  const [trackDropTarget, setTrackDropTarget] = useState<
    FileId | null | undefined
  >(undefined);

  // Off = one horizontally scrolling row per track (virtualised along its
  // lane). On = pages wrap onto as many rows as fit and each track grows as
  // tall as it needs, with the rows virtualised against the outer scroller.
  const [wrap, setWrap] = useState<boolean>(
    () =>
      fileState.files.ids.filter((id) => {
        const stub = fileState.files.byId[id];
        return stub != null && opensAsTrack(stub);
      }).length === 1,
  );
  const toggleWrap = useCallback(() => setWrap((prev) => !prev), []);

  // Scales the page tiles only: the tracks, headers and bar keep their size.
  const [zoom, setZoom] = useState(1);
  const zoomIn = useCallback(
    () => setZoom((z) => clampZoom(z + ZOOM_STEP)),
    [],
  );
  const zoomOut = useCallback(
    () => setZoom((z) => clampZoom(z - ZOOM_STEP)),
    [],
  );

  // The scrolling container each wrap-mode lane virtualises its rows against.
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  // Bumped whenever the stacked height of the tracks changes, so every lane
  // re-measures its offset within the scroller: one track growing shifts the
  // ones below it, and their row positions depend on that offset.
  const [layoutVersion, setLayoutVersion] = useState(0);

  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setLayoutVersion((version) => version + 1);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // Ctrl/Cmd + wheel zooms, matching the Multi-Tool page editor.
  useWheelZoom({ ref: scrollerRef, onZoomIn: zoomIn, onZoomOut: zoomOut });

  // Ctrl/Cmd + '+' / '-' zoom, '0' resets. Matches the Multi-Tool shortcuts.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        zoomIn();
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomOut();
      } else if (event.key === "0") {
        event.preventDefault();
        setZoom(1);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [zoomIn, zoomOut]);

  const totalPages = useMemo(() => totalPageCount(workspace), [workspace]);
  const changedSet = useMemo(() => new Set(changedFileIds), [changedFileIds]);
  // Page numbers are per track: "3" means the third page of each track.
  const numberedPages = useMemo(
    () =>
      workspace.order.flatMap((id) =>
        (workspace.tracks[id]?.pages ?? []).map((page, index) => ({
          id: page.id,
          pageNumber: index + 1,
        })),
      ),
    [workspace],
  );
  const longestTrack = useMemo(
    () =>
      Math.max(
        0,
        ...workspace.order.map((id) => workspace.tracks[id]?.pages.length ?? 0),
      ),
    [workspace],
  );
  const selectedPageIds = useMemo(
    () => [...selection.selectedIds],
    [selection.selectedIds],
  );
  const { setSelection, selectedIds } = selection;
  usePageTracksShortcuts({ selectedIds, dispatch });
  const selectNumbersEverywhere = useCallback(
    (pageNumbers: number[]) => {
      const wanted = new Set(pageNumbers);
      setSelection(
        numberedPages
          .filter((page) => wanted.has(page.pageNumber))
          .map((page) => page.id),
      );
    },
    [numberedPages, setSelection],
  );
  const selectNumbersInTrack = useCallback(
    (fileId: FileId, pageNumbers: number[]) => {
      const pages = workspace.tracks[fileId]?.pages ?? [];
      const inTrack = new Set(pages.map((page) => page.id));
      const chosen = pageNumbers
        .map((number) => pages[number - 1]?.id)
        .filter((id): id is string => id != null);
      setSelection([
        ...[...selectedIds].filter((id) => !inTrack.has(id)),
        ...chosen,
      ]);
    },
    [selectedIds, setSelection, workspace],
  );
  const numberSelection = useMemo(
    () => ({
      pages: numberedPages,
      maxPages: longestTrack,
      selectedPageIds,
      onSelect: selectNumbersEverywhere,
    }),
    [numberedPages, longestTrack, selectedPageIds, selectNumbersEverywhere],
  );

  const insertBlank = useCallback(
    (fileId: FileId, beforePageId: string | null) =>
      dispatch({ type: "insertBlank", fileId, beforePageId }),
    [dispatch],
  );

  const shiftPage = useCallback(
    (pageId: string, by: -1 | 1) => dispatch({ type: "shiftPage", pageId, by }),
    [dispatch],
  );

  const rotatePages = useCallback(
    (pageIds: string[], delta: number) =>
      dispatch({ type: "rotate", pageIds, delta }),
    [dispatch],
  );

  const deletePages = useCallback(
    (pageIds: string[]) => dispatch({ type: "delete", pageIds }),
    [dispatch],
  );

  const rotateSelection = useCallback(
    (delta: number) => rotatePages(Array.from(selection.selectedIds), delta),
    [rotatePages, selection.selectedIds],
  );

  const deleteSelection = useCallback(
    () => deletePages(Array.from(selection.selectedIds)),
    [deletePages, selection.selectedIds],
  );

  const insertBlankAfterSelection = useCallback(
    () =>
      dispatch({
        type: "insertBlankAfter",
        pageIds: Array.from(selection.selectedIds),
      }),
    [dispatch, selection.selectedIds],
  );

  const duplicatePages = useCallback(
    (pageIds: string[]) => dispatch({ type: "duplicate", pageIds }),
    [dispatch],
  );

  const duplicateSelection = useCallback(
    () => duplicatePages(Array.from(selection.selectedIds)),
    [duplicatePages, selection.selectedIds],
  );

  const splitAfterSelection = useCallback(
    () =>
      dispatch({
        type: "splitAfterSelected",
        pageIds: Array.from(selection.selectedIds),
      }),
    [dispatch, selection.selectedIds],
  );

  const clearSelection = selection.clear;
  const toggleSelectAll =
    totalPages > 0 && selection.selectedCount === totalPages
      ? selection.clear
      : selection.selectAll;

  /**
   * Moves one track before `beforeFileId` (or to the end when null). The
   * workspace order is authoritative (a split adds a track with no file), so
   * this reorders the workspace rather than the workbench file list.
   */
  // Track order follows the open-file list, so reordering a track reorders the
  // files (and so Active Files) and lands all file types in one sequence. A
  // split pins to its source, so it is not independently reorderable.
  const reorderTracks = useCallback(
    (sourceFileId: FileId, beforeFileId: FileId | null) => {
      if (sourceFileId === beforeFileId) return;
      if (workspace.tracks[sourceFileId]?.isNew) return;
      const fileIds = fileState.files.ids;
      if (!fileIds.includes(sourceFileId)) return;

      const without = fileIds.filter((id) => id !== sourceFileId);
      const at =
        beforeFileId == null ? without.length : without.indexOf(beforeFileId);
      const insertAt = at === -1 ? without.length : at;
      const newOrder = [
        ...without.slice(0, insertAt),
        sourceFileId,
        ...without.slice(insertAt),
      ];
      if (newOrder.every((id, i) => fileIds[i] === id)) return;
      fileActions.reorderFiles(newOrder);

      // Keep the workspace's own track sequence aligned with the files so page
      // moves and splits read the same order, without clearing pending edits.
      const srcIdx = newOrder.indexOf(sourceFileId);
      const beforeTrackId =
        newOrder
          .slice(srcIdx + 1)
          .find((id) => workspace.tracks[id] && !workspace.tracks[id]?.isNew) ??
        null;
      if (workspace.tracks[sourceFileId]) {
        dispatch({
          type: "reorderTrack",
          sourceId: sourceFileId,
          beforeId: beforeTrackId,
        });
      }
    },
    [dispatch, fileActions, fileState.files.ids, workspace],
  );

  const splitTrack = useCallback(
    (fileId: FileId, startPageId: string) =>
      dispatch({ type: "split", fileId, startPageId }),
    [dispatch],
  );

  const sensors = useSensors(useSensor(PointerSensor, POINTER_OPTIONS));

  // dnd-kit measures the grabbed node again after the drag's first render, by
  // which time the other selected pages have left and the tile has moved up
  // the lane. The overlay has to start from where the page was picked up.
  const grabbedRect = useRef<{ node: HTMLElement; rect: ClientRect } | null>(
    null,
  );
  const measuring = useMemo<MeasuringConfiguration>(
    () => ({
      draggable: {
        measure: (node) => {
          if (grabbedRect.current?.node !== node) {
            grabbedRect.current = {
              node,
              rect: getClientRect(node, { ignoreTransform: true }),
            };
          }
          return grabbedRect.current.rect;
        },
      },
    }),
    [],
  );

  // While a page drag has a target, the tracks are shown with the move already
  // made, so the other pages make room as the pointer goes. The moving pages
  // share the grabbed page's slot, and the overlay draws them as a stack.
  const shownWorkspace = useMemo(() => {
    if (draggingIds.size === 0) return workspace;
    const moved = dropHint
      ? movePages(
          workspace,
          Array.from(draggingIds),
          dropHint.fileId,
          dropHint.beforePageId,
        )
      : workspace;
    const carried = new Set(draggingIds);
    if (grabbedPageId != null) carried.delete(grabbedPageId);
    return withoutPages(moved, carried);
  }, [workspace, draggingIds, dropHint, grabbedPageId]);

  // Rebuilt per shown order rather than scanned per drag-over event: resolving
  // the hovered page by walking every track is O(pages) on every pointer move.
  const trackByPageId = useMemo(() => {
    const map = new Map<string, FileId>();
    shownWorkspace.order.forEach((fileId) => {
      shownWorkspace.tracks[fileId]?.pages.forEach((page) =>
        map.set(page.id, fileId),
      );
    });
    return map;
  }, [shownWorkspace]);

  const grabbedPage = useMemo(() => {
    if (grabbedPageId == null) return null;
    const fileId = trackByPageId.get(grabbedPageId);
    if (!fileId) return null;
    return (
      shownWorkspace.tracks[fileId]?.pages.find(
        (page) => page.id === grabbedPageId,
      ) ?? null
    );
  }, [grabbedPageId, shownWorkspace, trackByPageId]);

  // The rows to render, in open-file order: each PDF or image's track (followed
  // by any splits made from it), each loading PDF, and any other file as a disabled
  // track. One sequence shared by the view and the track-reorder drag.
  const displayRows = useMemo(() => {
    const splitsByParent = new Map<FileId, FileId[]>();
    for (const id of workspace.order) {
      const track = workspace.tracks[id];
      if (track?.isNew && track.splitFromFileId) {
        const siblings = splitsByParent.get(track.splitFromFileId) ?? [];
        siblings.push(id);
        splitsByParent.set(track.splitFromFileId, siblings);
      }
    }
    const pending = new Set(pendingFileIds);
    const unsupported = new Set(unsupportedFileIds);
    const rows: {
      kind: "track" | "split" | "pending" | "disabled";
      id: FileId;
    }[] = [];
    const placed = new Set<FileId>();
    const place = (kind: (typeof rows)[number]["kind"], id: FileId) => {
      rows.push({ kind, id });
      placed.add(id);
    };
    for (const fileId of fileState.files.ids) {
      const track = workspace.tracks[fileId];
      if (track && !track.isNew) {
        place("track", fileId);
        for (const splitId of splitsByParent.get(fileId) ?? [])
          place("split", splitId);
      } else if (pending.has(fileId)) {
        place("pending", fileId);
      } else if (unsupported.has(fileId)) {
        place("disabled", fileId);
      }
    }
    // A split whose source has closed still holds savable pages: keep it.
    for (const id of workspace.order)
      if (!placed.has(id) && workspace.tracks[id]) place("split", id);
    return rows;
  }, [fileState.files.ids, workspace, pendingFileIds, unsupportedFileIds]);

  const lastReorderableId = useMemo(() => {
    for (let i = displayRows.length - 1; i >= 0; i--)
      if (displayRows[i].kind !== "split") return displayRows[i].id;
    return null;
  }, [displayRows]);

  /**
   * Resolves the pointer position to "insert before this page" in the order as
   * shown. The anchor is never a dragged page, because those sit in different
   * places in the shown and the committed order. Over a dragged page a running
   * preview stays as it is: that page is already shown where it would land.
   */
  const resolveHint = useCallback(
    (
      overId: string | null,
      pointerX: number,
      pointerY: number,
      current: DropHint | null,
    ): DropHint | null => {
      if (!overId) {
        // A page leaving a wrapped track can take a row with it, which pulls
        // the tracks below up and out from under the pointer. Dropping the
        // target then would undo the preview, put the row back and loop, so
        // the target only clears once the pointer leaves the editor.
        const bounds = scrollerRef.current?.getBoundingClientRect();
        const inside =
          bounds != null &&
          pointerX >= bounds.left &&
          pointerX <= bounds.right &&
          pointerY >= bounds.top &&
          pointerY <= bounds.bottom;
        return inside ? current : null;
      }

      // Over a page: insert on whichever side of it the pointer is on.
      if (overId.startsWith(PAGE_PREFIX)) {
        const overPageId = overId.slice(PAGE_PREFIX.length);
        if (current && draggingIds.has(overPageId)) return current;
        const fileId = trackByPageId.get(overPageId);
        if (!fileId) return null;
        const pages = shownWorkspace.tracks[fileId]?.pages ?? [];
        const overIndex = pages.findIndex((page) => page.id === overPageId);
        if (overIndex === -1) return null;
        const rect = document
          .querySelector<HTMLElement>(`[data-page-id="${overPageId}"]`)
          ?.getBoundingClientRect();
        const dropAfter = rect ? pointerX > rect.left + rect.width / 2 : false;
        return {
          fileId,
          beforePageId: resolveAnchor(
            pages,
            pages[dropAfter ? overIndex + 1 : overIndex]?.id ?? null,
            draggingIds,
          ),
        };
      }

      // The lane itself (the gaps and empty space): drop into the gap nearest
      // the pointer rather than jumping to the end, so a page can be dropped
      // between two pages without hovering one of them exactly.
      let fileId: FileId | undefined;
      for (const prefix of [TRACK_PREFIX, ZONE_PREFIX])
        if (overId.startsWith(prefix))
          fileId = overId.slice(prefix.length) as FileId;
      if (!fileId) return null;
      const track = shownWorkspace.tracks[fileId];
      if (!track) return null;
      if (track.pages.length === 0) return { fileId, beforePageId: null };

      const tiles = Array.from(
        document
          .querySelector<HTMLElement>(`[data-track-lane="${fileId}"]`)
          ?.querySelectorAll<HTMLElement>("[data-page-id]") ?? [],
      );
      const nearest = tiles
        .flatMap((tile) => {
          const id = tile.getAttribute("data-page-id");
          if (id == null) return [];
          const rect = tile.getBoundingClientRect();
          const dist = Math.hypot(
            pointerX - (rect.left + rect.width / 2),
            pointerY - (rect.top + rect.height / 2),
          );
          return [{ id, rect, dist }];
        })
        .reduce<{ id: string; rect: DOMRect; dist: number } | null>(
          (best, candidate) =>
            best == null || candidate.dist < best.dist ? candidate : best,
          null,
        );
      if (nearest == null) return { fileId, beforePageId: null };
      if (current && draggingIds.has(nearest.id)) return current;
      const overIndex = track.pages.findIndex((p) => p.id === nearest.id);
      if (overIndex === -1) return { fileId, beforePageId: null };
      const dropAfter = pointerX > nearest.rect.left + nearest.rect.width / 2;
      return {
        fileId,
        beforePageId: resolveAnchor(
          track.pages,
          track.pages[dropAfter ? overIndex + 1 : overIndex]?.id ?? null,
          draggingIds,
        ),
      };
    },
    [draggingIds, shownWorkspace, trackByPageId],
  );

  /**
   * Track reorder target: insert before this file, or append when null.
   */
  const resolveTrackHint = useCallback(
    (overId: string | null, pointerY: number): FileId | null | undefined => {
      if (!overId || !overId.startsWith(ZONE_PREFIX)) return undefined;
      const overFileId = overId.slice(ZONE_PREFIX.length) as FileId;
      const index = displayRows.findIndex((row) => row.id === overFileId);
      if (index === -1) return undefined;

      const element = document.querySelector<HTMLElement>(
        `[data-track-file-id="${overFileId}"]`,
      );
      const rect = element?.getBoundingClientRect();
      const dropAfter = rect ? pointerY > rect.top + rect.height / 2 : false;
      // Insert before the next reorderable (non-split) row, or append at the end.
      for (let i = dropAfter ? index + 1 : index; i < displayRows.length; i++)
        if (displayRows[i].kind !== "split") return displayRows[i].id;
      return null;
    },
    [displayRows],
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      // A drag starts at offset zero with no target. dnd-kit can run
      // onDragMove once more after the previous drop, and the target that
      // leaves behind must not carry into this drag.
      lastMove.current = { delta: { x: 0, y: 0 }, hint: null };
      grabbedRect.current = null;
      setDropHint(null);
      setTrackDropTarget(undefined);
      const activeId = String(event.active.id);
      if (activeId.startsWith(HANDLE_PREFIX)) {
        setDraggingTrack(activeId.slice(HANDLE_PREFIX.length) as FileId);
        return;
      }
      const pageId = activeId.slice(PAGE_PREFIX.length);
      setGrabbedPageId(pageId);
      // Dragging a page that is part of the selection moves the whole
      // selection; dragging an unselected page moves only that page.
      const ids = selection.selectedIds.has(pageId)
        ? Array.from(selection.selectedIds)
        : [pageId];
      setDraggingIds(new Set(ids));
    },
    [selection.selectedIds],
  );

  // onDragMove, not onDragOver: which side of a tile the pointer is on changes
  // WITHOUT the hovered droppable changing, and onDragOver only fires on the
  // latter. Recomputing per move is what keeps the preview and the drop in sync.
  const handleDragMove = useCallback(
    (event: DragMoveEvent) => {
      const overId = hitOf(event);
      if (draggingTrack) {
        const target = resolveTrackHint(overId, pointerYOf(event));
        setTrackDropTarget(target === undefined ? undefined : target);
        return;
      }
      const current = lastMove.current.hint;
      const next = resolveHint(
        overId,
        pointerXOf(event),
        pointerYOf(event),
        current,
      );
      lastMove.current = { delta: event.delta, hint: next };
      // Most moves land on the same side of the same tile, so only a real
      // change re-renders the tracks.
      if (!sameHint(current, next)) setDropHint(next);
    },
    [draggingTrack, resolveHint, resolveTrackHint],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      if (draggingTrack) {
        const target = resolveTrackHint(hitOf(event), pointerYOf(event));
        const source = draggingTrack;
        setDraggingTrack(null);
        setTrackDropTarget(undefined);
        if (target !== undefined) reorderTracks(source, target);
        return;
      }

      // dnd-kit can report a release before it has run onDragMove for that
      // offset, on the first move of a drag as on any later one, so an offset
      // no move has resolved is resolved here. The offset the last move
      // resolved keeps its target, even when the tracks have shifted under
      // the still pointer since.
      const last = lastMove.current;
      let hint = last.hint;
      if (event.delta.x !== last.delta.x || event.delta.y !== last.delta.y) {
        hint = resolveHint(
          hitOf(event),
          pointerXOf(event),
          pointerYOf(event),
          hint,
        );
      }
      setDraggingIds(new Set());
      setDropHint(null);
      if (!hint || draggingIds.size === 0) return;
      dispatch({
        type: "move",
        pageIds: Array.from(draggingIds),
        targetFileId: hint.fileId,
        beforePageId: hint.beforePageId,
      });
    },
    [
      dispatch,
      draggingIds,
      draggingTrack,
      reorderTracks,
      resolveHint,
      resolveTrackHint,
    ],
  );

  const handleDragCancel = useCallback(() => {
    setDraggingIds(new Set());
    setDropHint(null);
    setDraggingTrack(null);
    setTrackDropTarget(undefined);
  }, []);

  const {
    setHasUnsavedChanges,
    registerNavigationWarningHandlers,
    unregisterNavigationWarningHandlers,
  } = useNavigationGuard();

  useEffect(() => {
    setHasUnsavedChanges(isDirty);
  }, [isDirty, setHasUnsavedChanges]);

  useEffect(() => {
    // Only the save route is offered: edits live in memory, so "discard" needs
    // no handler, and there is no separate export step to leave via.
    registerNavigationWarningHandlers({
      onApplyAndContinue: async () => {
        // The prompt only holds the navigation back on a throw.
        if (!(await save())) throw new Error("Saving page edits failed");
      },
    });
    return () => unregisterNavigationWarningHandlers();
  }, [
    save,
    registerNavigationWarningHandlers,
    unregisterNavigationWarningHandlers,
  ]);

  useEffect(
    () => () => {
      setHasUnsavedChanges(false);
    },
    [setHasUnsavedChanges],
  );

  const undo = useCallback(() => dispatch({ type: "undo" }), [dispatch]);
  const inspectionLifetime = useRef(new AbortController());
  useEffect(() => {
    const cancellation = new AbortController();
    inspectionLifetime.current = cancellation;
    return () => cancellation.abort();
  }, []);
  const redo = useCallback(() => dispatch({ type: "redo" }), [dispatch]);
  const saveNow = useCallback(() => {
    void save();
  }, [save]);

  // Exports what the editor shows: an unchanged track is its stored file, an
  // edited one or a split is rendered from its pages without being saved. A save
  // home versions the edits first, so the home and the workbench hold the same file.
  const getExportFiles = useCallback(
    async ({ commitEdits = false }: WorkbenchExportOptions = {}): Promise<
      WorkbenchExportFile[] | null
    > => {
      const committed =
        commitEdits && changedSet.size > 0 ? await save() : undefined;
      if (committed === null) return null;
      const lookup = {
        getStub: fileSelectors.getStirlingFileStub,
        getFile: fileSelectors.getFile,
        signal: inspectionLifetime.current.signal,
      };
      const trackIds = workspace.order.filter(
        (id) => (workspace.tracks[id]?.pages.length ?? 0) > 0,
      );
      try {
        assertFilesNotBlocked(
          policyIdsForTracks(
            workspace,
            trackIds.filter((id) => changedSet.has(id)),
            lookup.getStub,
          ),
        );
        const files: WorkbenchExportFile[] = [];
        for (const id of trackIds) {
          const track = workspace.tracks[id];
          if (!track) continue;
          const version = committed?.get(id);
          if (version) {
            files.push({
              file: version.file,
              fileId: version.file.fileId,
              stub: version.stub,
            });
            continue;
          }
          if (!changedSet.has(id)) {
            const file = lookup.getFile(id);
            if (file) files.push({ file, fileId: id });
            continue;
          }
          const built = await buildTrackFile(track, lookup);
          if (built) files.push({ file: built.file });
        }
        return files;
      } catch (error) {
        if (lookup.signal.aborted) return null;
        alertExportFailure(error, t);
        return null;
      }
    },
    [changedSet, fileSelectors, save, t, workspace],
  );

  const [downloadingSelection, setDownloadingSelection] = useState(false);
  const downloadSelection = useCallback(
    async (layout: SelectedPagesLayout) => {
      const lookup = {
        getStub: fileSelectors.getStirlingFileStub,
        getFile: fileSelectors.getFile,
        signal: inspectionLifetime.current.signal,
      };
      setDownloadingSelection(true);
      try {
        const policyIds = policyIdsForPages(
          workspace,
          selection.selectedIds,
          lookup.getStub,
        );
        assertFilesNotBlocked(policyIds);
        const built = await buildSelectedPagesFiles(
          workspace,
          selection.selectedIds,
          layout,
          lookup,
        );
        // A policy can fail while the files are being built.
        assertFilesNotBlocked(policyIds);
        for (const { file } of built) {
          await downloadFileWithPolicy({ data: file, filename: file.name });
        }
      } catch (error) {
        if (lookup.signal.aborted) return;
        alertExportFailure(error, t);
      } finally {
        setDownloadingSelection(false);
      }
    },
    [fileSelectors, selection.selectedIds, t, workspace],
  );
  const downloadSelectionNow = useCallback(
    (layout: SelectedPagesLayout) => {
      void downloadSelection(layout);
    },
    [downloadSelection],
  );

  // Closing a file drops every page sourced from it, including ones moved into
  // other tracks, so its pending edits are those of every track entangled with it.
  const [closeRequest, setCloseRequest] = useState<FileId | "all" | null>(null);
  const closeRequestEdits = useMemo(() => {
    if (closeRequest === null || closeRequest === "all") return changedFileIds;
    const entangled = tracksEntangledWith(workspace, new Set([closeRequest]));
    return changedFileIds.filter((id) => entangled.has(id));
  }, [changedFileIds, closeRequest, workspace]);

  const closeRequested = useCallback(() => {
    const request = closeRequest;
    setCloseRequest(null);
    if (request === "all") {
      void fileActions.clearAllFiles();
      return;
    }
    if (request === null) return;
    if (closeRequestEdits.length > 0) {
      dispatch({ type: "revert", fileIds: [request] });
    }
    void fileActions.removeFiles([request], false);
  }, [closeRequest, closeRequestEdits, dispatch, fileActions]);

  const saveAndCloseRequested = useCallback(async () => {
    const request = closeRequest;
    setCloseRequest(null);
    if (request === null) return;
    const versioned = await save(
      request === "all" ? undefined : closeRequestEdits,
    );
    if (!versioned) return;
    if (request === "all") {
      await fileActions.clearAllFiles();
      return;
    }
    // Saving versions the file under a new id; one that emptied is already closed.
    const savedId = versioned.get(request)?.file.fileId;
    if (savedId) setCloseOnceSaved(savedId);
  }, [closeRequest, closeRequestEdits, fileActions, save]);

  // The saved version only reaches file state on the next render, and removing
  // it before then leaves its resources behind.
  const [closeOnceSaved, setCloseOnceSaved] = useState<FileId | null>(null);
  useEffect(() => {
    if (!closeOnceSaved || !fileState.files.byId[closeOnceSaved]) return;
    setCloseOnceSaved(null);
    void fileActions.removeFiles([closeOnceSaved], false);
  }, [closeOnceSaved, fileActions, fileState.files.byId]);

  // An open file's name lives in storage, so renaming it is immediate, like
  // the file sidebar; a split has no file until saved, so only its track holds
  // the name it will be saved under.
  const renameTrack = useCallback(
    async (track: Track, name: string) => {
      if (!track.isNew) {
        const stub = fileSelectors.getStirlingFileStub(track.fileId);
        const saved = stub
          ? await renameStoredFile(
              stub,
              name,
              fileActions.updateStirlingFileStub,
            )
          : false;
        if (!saved) {
          throw new Error(
            t("fileSidebar.rename.error", "Could not rename the file."),
          );
        }
      }
      dispatch({ type: "renameTrack", fileId: track.fileId, name });
    },
    [fileSelectors, fileActions, dispatch, t],
  );

  useWorkbenchViewFileActions(
    useMemo(
      () => ({ getExportFiles, onClose: () => setCloseRequest("all") }),
      [getExportFiles],
    ),
  );

  const closingAll = closeRequest === "all";
  const hasCloseEdits = closeRequestEdits.length > 0;
  const closeConfirmModal = (
    <CloseFilesConfirmModal
      opened={closeRequest !== null}
      message={
        hasCloseEdits
          ? closeRequestEdits.length === 1
            ? t("confirmCloseUnsaved", "This file has unsaved changes.")
            : t("pageTracks.close.unsaved", "These files have unsaved changes.")
          : closingAll
            ? t(
                "pageTracks.close.message",
                "Are you sure you want to close all files?",
              )
            : t(
                "confirmCloseMessage",
                "Are you sure you want to close this file?",
              )
      }
      files={
        hasCloseEdits
          ? closeRequestEdits.map((id) => ({
              id,
              name: workspace.tracks[id]?.name ?? id,
            }))
          : closingAll || closeRequest === null
            ? []
            : [
                {
                  id: closeRequest,
                  name:
                    workspace.tracks[closeRequest]?.name ??
                    fileState.files.byId[closeRequest]?.name ??
                    closeRequest,
                },
              ]
      }
      closeLabel={
        hasCloseEdits
          ? t("confirmCloseDiscard", "Discard changes and close")
          : closingAll
            ? t("workbenchBar.closeAll", "Close All Files")
            : t("confirmCloseConfirm", "Close File")
      }
      onClose={closeRequested}
      onCancel={() => setCloseRequest(null)}
      onSave={hasCloseEdits ? () => void saveAndCloseRequested() : undefined}
    />
  );

  usePageTracksWorkbenchBarButtons({
    totalPages,
    selectedCount: selection.selectedCount,
    canUndo,
    canRedo,
    isDirty,
    saving,
    wrap,
    onToggleWrap: toggleWrap,
    canZoomIn: zoom < ZOOM_MAX,
    canZoomOut: zoom > ZOOM_MIN,
    onZoomIn: zoomIn,
    onZoomOut: zoomOut,
    onToggleSelectAll: toggleSelectAll,
    numberSelection,
    onRotate: rotateSelection,
    onDelete: deleteSelection,
    onInsertBlankAfter: insertBlankAfterSelection,
    onSplitAfter: splitAfterSelection,
    onDuplicate: duplicateSelection,
    downloadingSelection,
    onDownloadSelected: downloadSelectionNow,
    onUndo: undo,
    onRedo: redo,
    onSave: saveNow,
  });

  const renderTrackRow = (fileId: FileId) => {
    const track = shownWorkspace.tracks[fileId];
    if (!track) return null;
    const stub = fileState.files.byId[fileId];
    return (
      <TrackRow
        track={track}
        name={track.name}
        isNew={track.isNew}
        versionNumber={stub?.versionNumber}
        selectedIds={selection.selectedIds}
        draggingIds={draggingIds}
        wrap={wrap}
        zoom={zoom}
        scrollerRef={scrollerRef}
        layoutVersion={layoutVersion}
        trackDragging={draggingTrack === fileId}
        changed={changedSet.has(fileId)}
        thumbnails={thumbnails}
        onSelectPage={selection.selectPage}
        onSelectTrack={selection.selectTrack}
        onSelectNumbers={selectNumbersInTrack}
        onOpenInViewer={openInViewer}
        onRename={renameTrack}
        onClearSelection={clearSelection}
        onSplit={splitTrack}
        onInsertBlank={insertBlank}
        onRotate={rotatePages}
        onDelete={deletePages}
        onDuplicate={duplicatePages}
        onShiftPage={shiftPage}
        onClose={setCloseRequest}
      />
    );
  };

  if (!hasEditableFiles && unsupportedFileIds.length === 0) {
    return (
      <Center h="100%">
        {closeConfirmModal}
        <Stack align="center" gap="xs">
          <Text c="dimmed">
            {t("pageTracks.empty.title", "No PDF files loaded")}
          </Text>
          <Text size="sm" c="dimmed">
            {t(
              "pageTracks.empty.body",
              "Add PDFs to expand them into editable page tracks",
            )}
          </Text>
        </Stack>
      </Center>
    );
  }

  return (
    <div className={styles.root} data-testid="page-tracks">
      {closeConfirmModal}
      <LoadingOverlay
        visible={saving}
        loaderProps={{
          children: (
            <Stack align="center" gap="xs">
              <Loader />
              <Text size="sm">
                {progress
                  ? t(
                      "pageTracks.savingProgress",
                      "Saving {{done}} of {{total}}",
                      {
                        done: progress.done,
                        total: progress.total,
                      },
                    )
                  : t("pageTracks.saving", "Saving...")}
              </Text>
            </Stack>
          ),
        }}
      />

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        measuring={measuring}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <RemeasureDropTargets layout={shownWorkspace} />
        <div
          ref={scrollerRef}
          className={styles.scroller}
          data-scrolling-container="true"
          onClick={(event) => {
            if (event.target === event.currentTarget) clearSelection();
          }}
        >
          <div
            ref={contentRef}
            className={styles.scrollerContent}
            onClick={(event) => {
              if (event.target === event.currentTarget) clearSelection();
            }}
          >
            {displayRows.map((row) => {
              const dropBefore =
                draggingTrack != null && trackDropTarget === row.id;
              const dropAfterLast =
                draggingTrack != null &&
                trackDropTarget === null &&
                row.id === lastReorderableId;
              const slotClass = [
                styles.trackSlot,
                dropBefore ? styles.trackDropBefore : "",
                dropAfterLast ? styles.trackDropAfterLast : "",
              ]
                .filter(Boolean)
                .join(" ");
              let content: ReactNode;
              if (row.kind === "track" || row.kind === "split") {
                content = renderTrackRow(row.id);
              } else if (row.kind === "disabled") {
                content = (
                  <DisabledFileTrack
                    fileId={row.id}
                    name={fileState.files.byId[row.id]?.name ?? row.id}
                    onClose={() => setCloseRequest(row.id)}
                  />
                );
              } else {
                content = (
                  <div className={styles.track}>
                    <header className={styles.trackHeader}>
                      <span className={styles.trackName}>
                        <PrivateContent>
                          {truncateCenter(
                            fileState.files.byId[row.id]?.name ?? row.id,
                            40,
                          )}
                        </PrivateContent>
                      </span>
                      <span className={styles.trackMeta}>
                        {t("pageTracks.readingPages", "Reading pages...")}
                      </span>
                    </header>
                    <div className={`${styles.lane} ${styles.laneEmpty}`}>
                      <Loader size="sm" />
                    </div>
                  </div>
                );
              }
              return (
                <div key={row.id} className={slotClass}>
                  {content}
                </div>
              );
            })}
          </div>
        </div>

        {/* In place, the page would pass under the workbench bar, which
            stacks above the editor. */}
        {createPortal(
          <DragOverlay dropAnimation={null}>
            {draggingIds.size > 0 && grabbedPage && (
              <PageDragPreview
                page={grabbedPage}
                count={draggingIds.size}
                thumbnails={thumbnails}
                zoom={zoom}
              />
            )}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
    </div>
  );
}
