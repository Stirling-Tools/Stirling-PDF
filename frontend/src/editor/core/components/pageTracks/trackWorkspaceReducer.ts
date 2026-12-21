import { FileId } from "@editor/types/file";
import { createFileId } from "@editor/types/fileContext";
import {
  BlankTrackPage,
  PageCrop,
  PageSize,
  Track,
  TrackPage,
  TrackSource,
  TrackWorkspace,
  emptyWorkspace,
  isSourcePage,
  trackSignature,
  allPages,
} from "@editor/components/pageTracks/types";
import {
  cropFromSeen,
  seenSize,
  shareSeenCrop,
  type SeenCrop,
} from "@editor/components/pageTracks/pageCrop";

const MAX_HISTORY = 100;

/** A blank page's size when no neighbouring page records one. */
const A4_SIZE: PageSize = { width: 595.28, height: 841.89 };

export interface TrackEditorState {
  present: TrackWorkspace;
  /** Last saved (or freshly synced) state: what "dirty" is measured against. */
  baseline: TrackWorkspace;
  /** Per-file content/page-count/rotation fingerprint, so an outside edit rebuilds. */
  sourceSignatures: Record<FileId, string>;
  past: TrackWorkspace[];
  future: TrackWorkspace[];
  /** Monotonic page-id counter, held in state to keep the reducer pure. */
  seq: number;
  /**
   * The order a save wants once its new files arrive. A saved file (a version,
   * or a materialised split) gets a brand-new id, which sync would otherwise
   * append at the end; this holds the intended sequence so the next sync can
   * drop each new file into its old slot.
   */
  pendingOrder: FileId[] | null;
}

export type TrackEditorAction =
  | { type: "sync"; sources: TrackSource[] }
  | { type: "rotate"; pageIds: string[]; delta: number }
  /** Sets or clears (null) each listed page's crop, as one undo step. Blank pages are skipped. */
  | { type: "crop"; crops: { pageId: string; crop: PageCrop | null }[] }
  /**
   * One crop for several pages, as it looks on screen: each page loses the
   * same on-screen edges by the same distance in points, worked out in its own
   * frame so a page shown turned is cut on the edge it shows.
   */
  | { type: "cropAsSeen"; pageIds: string[]; crop: SeenCrop | null }
  | { type: "delete"; pageIds: string[] }
  | {
      type: "move";
      pageIds: string[];
      targetFileId: FileId;
      /** Insert before this page, or append when null. */
      beforePageId: string | null;
    }
  | {
      type: "split";
      /** The track to split. */
      fileId: FileId;
      /** The page that becomes the first page of the new track. */
      startPageId: string;
    }
  /** Splits every track after each selected page: the pages past each boundary
   *  become new tracks, so a page selection yields the same cuts the gap
   *  scissors make one at a time. */
  | { type: "splitAfterSelected"; pageIds: string[] }
  | {
      type: "reorderTrack";
      sourceId: FileId;
      /** Move before this track, or to the end when null. */
      beforeId: FileId | null;
    }
  | {
      type: "insertBlank";
      fileId: FileId;
      /** Insert before this page, or append when null. */
      beforePageId: string | null;
    }
  /** A blank page after each of these, sized and turned like it. */
  | { type: "insertBlankAfter"; pageIds: string[] }
  | { type: "duplicate"; pageIds: string[] }
  /** Swaps a page with its neighbour in the same track. */
  | { type: "shiftPage"; pageId: string; by: -1 | 1 }
  | { type: "dropTracks"; fileIds: FileId[] }
  /** Renames a track everywhere it appears, history included: a name is not a
   *  page edit, so undo must not bring the old one back. */
  | { type: "renameTrack"; fileId: FileId; name: string }
  /** Drops the just-saved split tracks and records the order their new files
   *  should take, so sync slots each one back where its track sat. */
  | {
      type: "reconcileAfterSave";
      dropTrackIds: FileId[];
      /** Intended final order, in new file ids. */
      order: FileId[];
    }
  /** Reverts these files' tracks, and every track entangled with them, to
   *  their saved state; entangled splits are dropped. */
  | { type: "revert"; fileIds: FileId[] }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "reset" };

export const initialTrackEditorState: TrackEditorState = {
  present: emptyWorkspace,
  baseline: emptyWorkspace,
  sourceSignatures: {},
  past: [],
  future: [],
  seq: 0,
  pendingOrder: null,
};

const sourceSignature = (source: TrackSource): string =>
  `${source.contentKey}:${source.pageCount}:${source.rotations.join(",")}`;

function buildTrack(source: TrackSource, seq: number): [Track, number] {
  const pages: TrackPage[] = [];
  let next = seq;
  for (let i = 0; i < source.pageCount; i++) {
    pages.push({
      kind: "source",
      id: `tp-${next++}`,
      sourceFileId: source.fileId,
      sourcePageNumber: i + 1,
      sourceContentKey: source.contentKey,
      rotation: normalizeRotation(source.rotations[i] ?? 0),
      width: source.sizes[i]?.width ?? 0,
      height: source.sizes[i]?.height ?? 0,
    });
  }
  return [
    { fileId: source.fileId, name: source.name, isNew: false, pages },
    next,
  ];
}

/**
 * A blank page that looks like `neighbour`: same size and rotation, so one
 * inserted after a landscape page is landscape too. A4 when there is no
 * neighbour or its size is unknown.
 */
function blankPageLike(
  neighbour: TrackPage | undefined,
  id: string,
): BlankTrackPage {
  const sized =
    neighbour != null && neighbour.width > 0 && neighbour.height > 0;
  return {
    kind: "blank",
    id,
    rotation: neighbour?.rotation ?? 0,
    width: sized ? neighbour.width : A4_SIZE.width,
    height: sized ? neighbour.height : A4_SIZE.height,
  };
}

/**
 * A unique display name for a split, from the parent's with a `_split` suffix;
 * a counter breaks ties when a document is split more than once.
 */
function splitName(base: string, taken: Set<string>): string {
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  const primary = `${stem}_split${ext}`;
  if (!taken.has(primary)) return primary;
  let n = 2;
  let candidate = `${stem}_split (${n})${ext}`;
  while (taken.has(candidate)) candidate = `${stem}_split (${++n})${ext}`;
  return candidate;
}

export const normalizeRotation = (degrees: number): number =>
  (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;

/** Applies `mutate` to every track, dropping unchanged tracks by reference. */
function mapTracks(
  workspace: TrackWorkspace,
  mutate: (pages: TrackPage[], fileId: FileId) => TrackPage[],
): TrackWorkspace {
  let changed = false;
  const tracks: Record<FileId, Track> = {};
  for (const fileId of workspace.order) {
    const track = workspace.tracks[fileId];
    if (!track) continue;
    const pages = mutate(track.pages, fileId);
    if (pages === track.pages) {
      tracks[fileId] = track;
    } else {
      tracks[fileId] = { ...track, pages };
      changed = true;
    }
  }
  return changed ? { order: workspace.order, tracks } : workspace;
}

function withEdit(
  state: TrackEditorState,
  next: TrackWorkspace,
): TrackEditorState {
  if (next === state.present) return state;
  return {
    ...state,
    present: next,
    past: [...state.past, state.present].slice(-MAX_HISTORY),
    future: [],
  };
}

/**
 * The given files plus every track sharing a page with them, transitively: a
 * page moved between two tracks ties their edits together, so voiding one
 * side's edits and keeping the other's would lose or duplicate that page.
 */
export function tracksEntangledWith(
  workspace: TrackWorkspace,
  fileIds: Set<FileId>,
): Set<FileId> {
  const involved = new Set(fileIds);
  let grew = fileIds.size > 0;
  while (grew) {
    grew = false;
    for (const id of workspace.order) {
      const track = workspace.tracks[id];
      if (!track) continue;
      const sources = track.pages.filter(isSourcePage);
      const touches =
        involved.has(id) || sources.some((p) => involved.has(p.sourceFileId));
      if (!touches) continue;
      for (const fileId of [id, ...sources.map((p) => p.sourceFileId)]) {
        if (involved.has(fileId)) continue;
        involved.add(fileId);
        grew = true;
      }
    }
  }
  return involved;
}

/**
 * Reconciles the open files into the workspace. The workspace order is
 * authoritative (splits and reorders live only here, not in the file list), so
 * this preserves it: file-backed tracks are kept or rebuilt in place, split
 * tracks are kept (their pages pruned if a source file closed), closed files
 * drop out, and newly opened files are appended. A file whose bytes changed
 * voids the edits of every track entangled with it: those rebuild from their
 * files and entangled splits are dropped.
 */
function syncSources(
  state: TrackEditorState,
  sources: TrackSource[],
): TrackEditorState {
  const signatures: Record<FileId, string> = {};
  sources.forEach((source) => {
    signatures[source.fileId] = sourceSignature(source);
  });
  const liveIds = new Set(sources.map((s) => s.fileId));
  const sourceById = new Map(sources.map((s) => [s.fileId, s]));
  const replaced = new Set(
    sources
      .filter((s) => {
        const previous = state.sourceSignatures[s.fileId];
        return previous !== undefined && previous !== signatures[s.fileId];
      })
      .map((s) => s.fileId),
  );
  const reset = tracksEntangledWith(state.present, replaced);

  // A closed file's bytes are gone, so pages it sourced can't be saved anywhere.
  const pruneDead = (pages: TrackPage[]): TrackPage[] => {
    const kept = pages.filter(
      (p) => !isSourcePage(p) || liveIds.has(p.sourceFileId),
    );
    return kept.length === pages.length ? pages : kept;
  };

  let seq = state.seq;
  // A file opening/closing, or its bytes changing, can leave undo entries
  // referencing pages that no longer exist — drop history then, but keep it
  // through a pure re-sync that changes nothing.
  let historyValid = true;
  const tracks: Record<FileId, Track> = {};
  const baselineTracks: Record<FileId, Track> = {};
  const order: FileId[] = [];

  for (const id of state.present.order) {
    const track = state.present.tracks[id];
    if (!track) continue;

    if (track.isNew) {
      // Its pages go back to the files they came from, which are all rebuilt.
      if (reset.has(id)) {
        historyValid = false;
        continue;
      }
      const pages = pruneDead(track.pages);
      if (pages.length === 0) {
        historyValid = false;
        continue;
      }
      if (pages !== track.pages) historyValid = false;
      tracks[id] = pages === track.pages ? track : { ...track, pages };
      const prevBaseline = state.baseline.tracks[id];
      if (prevBaseline) baselineTracks[id] = prevBaseline;
      order.push(id);
      continue;
    }

    const source = sourceById.get(track.fileId);
    if (!source) {
      // File-backed track whose file has closed.
      historyValid = false;
      continue;
    }
    if (reset.has(id)) {
      // Pending edits describe bytes that no longer exist.
      const [rebuilt, nextSeq] = buildTrack(source, seq);
      seq = nextSeq;
      tracks[id] = rebuilt;
      baselineTracks[id] = rebuilt;
      historyValid = false;
    } else {
      const pages = pruneDead(track.pages);
      if (pages !== track.pages) historyValid = false;
      const next =
        pages === track.pages && track.name === source.name
          ? track
          : { ...track, pages, name: source.name };
      tracks[id] = next;
      baselineTracks[id] = state.baseline.tracks[id] ?? next;
    }
    order.push(id);
  }

  // Newly opened files, not yet represented, join at the end.
  for (const source of sources) {
    if (tracks[source.fileId]) continue;
    const [track, nextSeq] = buildTrack(source, seq);
    seq = nextSeq;
    tracks[source.fileId] = track;
    baselineTracks[source.fileId] = track;
    order.push(source.fileId);
    historyValid = false;
  }

  // A save's new files appended at the end above; a pending order from that save
  // pulls each one back to the slot its track held. Applied once, then cleared,
  // so a later unrelated sync can't reshuffle on a stale order.
  const placed = new Set(
    (state.pendingOrder ?? []).filter((id) => tracks[id] != null),
  );
  const finalOrder = state.pendingOrder
    ? [
        ...state.pendingOrder.filter((id) => placed.has(id)),
        ...order.filter((id) => !placed.has(id)),
      ]
    : order;

  const orderUnchanged =
    finalOrder.length === state.present.order.length &&
    finalOrder.every((id, i) => state.present.order[i] === id);
  const tracksUnchanged =
    orderUnchanged &&
    finalOrder.every((id) => tracks[id] === state.present.tracks[id]);
  const signaturesUnchanged =
    liveIds.size === Object.keys(state.sourceSignatures).length &&
    sources.every(
      (s) => state.sourceSignatures[s.fileId] === signatures[s.fileId],
    );
  if (tracksUnchanged && signaturesUnchanged && state.pendingOrder == null)
    return state;

  return {
    present: { order: finalOrder, tracks },
    baseline: { order: finalOrder, tracks: baselineTracks },
    sourceSignatures: signatures,
    past: historyValid ? state.past : [],
    future: historyValid ? state.future : [],
    seq,
    pendingOrder: null,
  };
}

export function trackEditorReducer(
  state: TrackEditorState,
  action: TrackEditorAction,
): TrackEditorState {
  switch (action.type) {
    case "sync":
      return syncSources(state, action.sources);

    case "rotate": {
      if (action.pageIds.length === 0 || action.delta === 0) return state;
      const ids = new Set(action.pageIds);
      const next = mapTracks(state.present, (pages) => {
        if (!pages.some((p) => ids.has(p.id))) return pages;
        return pages.map((p) =>
          ids.has(p.id)
            ? { ...p, rotation: normalizeRotation(p.rotation + action.delta) }
            : p,
        );
      });
      return withEdit(state, next);
    }

    case "cropAsSeen": {
      const ids = new Set(action.pageIds);
      const crops = allPages(state.present)
        .filter((page) => ids.has(page.id))
        .map((page) => ({
          pageId: page.id,
          crop:
            action.crop &&
            cropFromSeen(
              shareSeenCrop(action.crop, seenSize(page, page.rotation)),
              page.rotation,
            ),
        }));
      return trackEditorReducer(state, { type: "crop", crops });
    }

    case "crop": {
      if (action.crops.length === 0) return state;
      const crops = new Map(action.crops.map((c) => [c.pageId, c.crop]));
      let changed = false;
      const next = mapTracks(state.present, (pages) => {
        if (!pages.some((p) => crops.has(p.id))) return pages;
        return pages.map((p) => {
          if (!crops.has(p.id) || !isSourcePage(p)) return p;
          const crop = crops.get(p.id) ?? undefined;
          if (sameCrop(p.crop, crop)) return p;
          changed = true;
          const { crop: _previous, ...rest } = p;
          return crop ? { ...rest, crop } : rest;
        });
      });
      return changed ? withEdit(state, next) : state;
    }

    case "delete": {
      if (action.pageIds.length === 0) return state;
      const ids = new Set(action.pageIds);
      const next = mapTracks(state.present, (pages) => {
        const kept = pages.filter((p) => !ids.has(p.id));
        return kept.length === pages.length ? pages : kept;
      });
      return withEdit(state, next);
    }

    case "move": {
      const { pageIds, targetFileId, beforePageId } = action;
      if (pageIds.length === 0) return state;
      const target = state.present.tracks[targetFileId];
      if (!target) return state;

      const moving = new Set(pageIds);
      // Take the pages in workspace order so a multi-select keeps its sequence.
      const moved: TrackPage[] = [];
      for (const fileId of state.present.order) {
        for (const page of state.present.tracks[fileId]?.pages ?? []) {
          if (moving.has(page.id)) moved.push(page);
        }
      }
      if (moved.length === 0) return state;

      // Resolve the anchor against the track as it stands now, skipping over
      // the pages being moved: the anchor is often one of them (dropping a
      // selection onto itself), and it will not exist after the strip below.
      const anchorId = resolveAnchor(target.pages, beforePageId, moving);

      const stripped = mapTracks(state.present, (pages) => {
        const kept = pages.filter((p) => !moving.has(p.id));
        return kept.length === pages.length ? pages : kept;
      });

      const targetPages = stripped.tracks[targetFileId]?.pages ?? [];
      const anchorIndex =
        anchorId == null
          ? targetPages.length
          : targetPages.findIndex((p) => p.id === anchorId);
      const insertAt = anchorIndex === -1 ? targetPages.length : anchorIndex;

      const nextTargetPages = [
        ...targetPages.slice(0, insertAt),
        ...moved,
        ...targetPages.slice(insertAt),
      ];

      const next: TrackWorkspace = {
        order: stripped.order,
        tracks: {
          ...stripped.tracks,
          [targetFileId]: {
            ...stripped.tracks[targetFileId],
            pages: nextTargetPages,
          },
        },
      };

      if (trackSignaturesMatch(state.present, next)) return state;
      return withEdit(state, next);
    }

    case "split": {
      const { fileId, startPageId } = action;
      const track = state.present.tracks[fileId];
      if (!track) return state;
      const idx = track.pages.findIndex((p) => p.id === startPageId);
      // A split before the first page (or a missing page) is a no-op.
      if (idx <= 0) return state;

      const newId = createFileId();
      const taken = new Set(
        state.present.order
          .map((id) => state.present.tracks[id]?.name)
          .filter((name): name is string => name != null),
      );
      const newTrack: Track = {
        fileId: newId,
        name: splitName(track.name, taken),
        isNew: true,
        splitFromFileId: track.isNew ? track.splitFromFileId : fileId,
        pages: track.pages.slice(idx),
      };

      const orderIdx = state.present.order.indexOf(fileId);
      const nextOrder = [
        ...state.present.order.slice(0, orderIdx + 1),
        newId,
        ...state.present.order.slice(orderIdx + 1),
      ];
      const next: TrackWorkspace = {
        order: nextOrder,
        tracks: {
          ...state.present.tracks,
          [fileId]: { ...track, pages: track.pages.slice(0, idx) },
          [newId]: newTrack,
        },
      };
      return withEdit(state, next);
    }

    case "splitAfterSelected": {
      const selected = new Set(action.pageIds);
      if (selected.size === 0) return state;
      const taken = new Set(
        state.present.order
          .map((id) => state.present.tracks[id]?.name)
          .filter((name): name is string => name != null),
      );
      const order: FileId[] = [];
      const tracks: Record<FileId, Track> = {};
      let changed = false;

      for (const fileId of state.present.order) {
        const track = state.present.tracks[fileId];
        if (!track) continue;

        // A boundary after a selected page, except the last page of the track:
        // splitting there would just make an empty tail.
        const boundaries = track.pages.reduce<number[]>((cuts, page, i) => {
          if (selected.has(page.id) && i < track.pages.length - 1)
            cuts.push(i + 1);
          return cuts;
        }, []);
        if (boundaries.length === 0) {
          tracks[fileId] = track;
          order.push(fileId);
          continue;
        }

        changed = true;
        const starts = [0, ...boundaries];
        const ends = [...boundaries, track.pages.length];
        starts.forEach((start, segment) => {
          const pages = track.pages.slice(start, ends[segment]);
          if (segment === 0) {
            tracks[fileId] = { ...track, pages };
            order.push(fileId);
            return;
          }
          const newId = createFileId();
          const name = splitName(track.name, taken);
          taken.add(name);
          tracks[newId] = {
            fileId: newId,
            name,
            isNew: true,
            splitFromFileId: track.isNew ? track.splitFromFileId : fileId,
            pages,
          };
          order.push(newId);
        });
      }

      if (!changed) return state;
      return withEdit(state, { order, tracks });
    }

    case "reorderTrack": {
      const { sourceId, beforeId } = action;
      const current = state.present.order;
      if (!current.includes(sourceId)) return state;
      const without = current.filter((id) => id !== sourceId);
      const at = beforeId == null ? without.length : without.indexOf(beforeId);
      const insertAt = at === -1 ? without.length : at;
      const nextOrder = [
        ...without.slice(0, insertAt),
        sourceId,
        ...without.slice(insertAt),
      ];
      if (nextOrder.every((id, i) => current[i] === id)) return state;
      // Reorder is not a page edit, so it stays out of the undo history and
      // does not touch the baseline (pending edits remain pending).
      return {
        ...state,
        present: { order: nextOrder, tracks: state.present.tracks },
        baseline: { order: nextOrder, tracks: state.baseline.tracks },
      };
    }

    case "renameTrack": {
      const { fileId, name } = action;
      const track = state.present.tracks[fileId];
      if (!track || track.name === name) return state;
      const rename = (workspace: TrackWorkspace): TrackWorkspace => {
        const target = workspace.tracks[fileId];
        if (!target || target.name === name) return workspace;
        return {
          ...workspace,
          tracks: { ...workspace.tracks, [fileId]: { ...target, name } },
        };
      };
      return {
        ...state,
        present: rename(state.present),
        baseline: rename(state.baseline),
        past: state.past.map(rename),
        future: state.future.map(rename),
      };
    }

    case "dropTracks": {
      const drop = new Set(action.fileIds);
      if (!state.present.order.some((id) => drop.has(id))) return state;
      const order = state.present.order.filter((id) => !drop.has(id));
      const tracks: Record<FileId, Track> = {};
      const baselineTracks: Record<FileId, Track> = {};
      for (const id of order) {
        const track = state.present.tracks[id];
        if (track) tracks[id] = track;
        const baseline = state.baseline.tracks[id];
        if (baseline) baselineTracks[id] = baseline;
      }
      // Removing a track is structural, like a sync: its pages must not linger
      // in the undo history.
      return {
        ...state,
        present: { order, tracks },
        baseline: { order, tracks: baselineTracks },
        past: [],
        future: [],
      };
    }

    case "reconcileAfterSave": {
      const drop = new Set(action.dropTrackIds);
      const order = state.present.order.filter((id) => !drop.has(id));
      const tracks: Record<FileId, Track> = {};
      const baselineTracks: Record<FileId, Track> = {};
      for (const id of order) {
        const track = state.present.tracks[id];
        if (track) tracks[id] = track;
        const baseline = state.baseline.tracks[id];
        if (baseline) baselineTracks[id] = baseline;
      }
      return {
        ...state,
        present: { order, tracks },
        baseline: { order, tracks: baselineTracks },
        pendingOrder: action.order,
        past: [],
        future: [],
      };
    }

    case "insertBlank": {
      const track = state.present.tracks[action.fileId];
      if (!track) return state;
      const at =
        action.beforePageId == null
          ? track.pages.length
          : track.pages.findIndex((p) => p.id === action.beforePageId);
      if (at < 0) return state;
      const blank = blankPageLike(
        track.pages[at - 1] ?? track.pages[at],
        `tp-${state.seq}`,
      );
      const pages = [
        ...track.pages.slice(0, at),
        blank,
        ...track.pages.slice(at),
      ];
      const next: TrackWorkspace = {
        order: state.present.order,
        tracks: {
          ...state.present.tracks,
          [action.fileId]: { ...track, pages },
        },
      };
      return { ...withEdit(state, next), seq: state.seq + 1 };
    }

    case "insertBlankAfter": {
      const after = new Set(action.pageIds);
      let seq = state.seq;
      const next = mapTracks(state.present, (pages) => {
        if (!pages.some((p) => after.has(p.id))) return pages;
        return pages.flatMap((p) =>
          after.has(p.id) ? [p, blankPageLike(p, `tp-${seq++}`)] : [p],
        );
      });
      if (next === state.present) return state;
      return { ...withEdit(state, next), seq };
    }

    case "duplicate": {
      const duplicated = new Set(action.pageIds);
      let seq = state.seq;
      const next = mapTracks(state.present, (pages) => {
        const copies = pages
          .filter((p) => duplicated.has(p.id))
          .map((p) => ({ ...p, id: `tp-${seq++}` }));
        if (copies.length === 0) return pages;

        // A bulk duplicate keeps the selected pages in document order and
        // inserts the whole block after the last selected page; a single page
        // still lands immediately after its source.
        let lastSelected = -1;
        pages.forEach((page, index) => {
          if (duplicated.has(page.id)) lastSelected = index;
        });
        const result = [...pages];
        result.splice(lastSelected + 1, 0, ...copies);
        return result;
      });
      if (next === state.present) return state;
      return { ...withEdit(state, next), seq };
    }

    case "shiftPage": {
      const next = mapTracks(state.present, (pages) => {
        const from = pages.findIndex((p) => p.id === action.pageId);
        const to = from + action.by;
        if (from < 0 || to < 0 || to >= pages.length) return pages;
        const shifted = [...pages];
        [shifted[from], shifted[to]] = [shifted[to], shifted[from]];
        return shifted;
      });
      return withEdit(state, next);
    }

    case "revert": {
      const involved = tracksEntangledWith(
        state.present,
        new Set(action.fileIds),
      );
      const order = state.present.order.filter(
        (id) => !(involved.has(id) && state.present.tracks[id]?.isNew),
      );
      const tracks: Record<FileId, Track> = {};
      const baselineTracks: Record<FileId, Track> = {};
      for (const id of order) {
        const track = state.present.tracks[id];
        if (!track) continue;
        const baseline = state.baseline.tracks[id];
        tracks[id] = involved.has(id) && baseline ? baseline : track;
        if (baseline) baselineTracks[id] = baseline;
      }
      // Undo entries could revive the reverted edits alongside the saved state.
      return {
        ...state,
        present: { order, tracks },
        baseline: { order, tracks: baselineTracks },
        past: [],
        future: [],
      };
    }

    case "undo": {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        ...state,
        present: previous,
        past: state.past.slice(0, -1),
        future: [state.present, ...state.future].slice(0, MAX_HISTORY),
      };
    }

    case "redo": {
      if (state.future.length === 0) return state;
      const [next, ...rest] = state.future;
      return {
        ...state,
        present: next,
        past: [...state.past, state.present].slice(-MAX_HISTORY),
        future: rest,
      };
    }

    case "reset":
      return {
        ...state,
        present: state.baseline,
        past: [],
        future: [],
      };

    default:
      return state;
  }
}

/**
 * The first page at or after `beforePageId` that is not itself being moved, or
 * null to append. Returns null when the anchor is not in this track at all.
 */
function resolveAnchor(
  pages: TrackPage[],
  beforePageId: string | null,
  moving: Set<string>,
): string | null {
  if (beforePageId == null) return null;
  const start = pages.findIndex((p) => p.id === beforePageId);
  if (start === -1) return null;
  for (let i = start; i < pages.length; i++) {
    if (!moving.has(pages[i].id)) return pages[i].id;
  }
  return null;
}

/** Far below a visible change; screen-space round trips drift by about 1e-16. */
const CROP_EPSILON = 1e-9;

function sameCrop(a: PageCrop | undefined, b: PageCrop | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.x - b.x) < CROP_EPSILON &&
    Math.abs(a.y - b.y) < CROP_EPSILON &&
    Math.abs(a.width - b.width) < CROP_EPSILON &&
    Math.abs(a.height - b.height) < CROP_EPSILON
  );
}

function trackSignaturesMatch(a: TrackWorkspace, b: TrackWorkspace): boolean {
  if (a.order.length !== b.order.length) return false;
  return a.order.every((fileId, i) => {
    if (b.order[i] !== fileId) return false;
    const left = a.tracks[fileId]?.pages ?? [];
    const right = b.tracks[fileId]?.pages ?? [];
    return (
      left.length === right.length && left.every((p, j) => p.id === right[j].id)
    );
  });
}

/** File ids whose page list differs from the last saved baseline. */
export function changedTrackIds(state: TrackEditorState): FileId[] {
  return state.present.order.filter((fileId) => {
    const current = state.present.tracks[fileId]?.pages ?? [];
    const original = state.baseline.tracks[fileId]?.pages ?? [];
    return trackSignature(current) !== trackSignature(original);
  });
}
