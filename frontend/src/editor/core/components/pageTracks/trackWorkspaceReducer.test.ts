import { describe, expect, it } from "vitest";

import { FileId } from "@editor/types/file";
import {
  TrackSource,
  isSourcePage,
  sourcePageKey,
  trackSignature,
} from "@editor/components/pageTracks/types";
import {
  TrackEditorState,
  changedTrackIds,
  initialTrackEditorState,
  trackEditorReducer,
} from "@editor/components/pageTracks/trackWorkspaceReducer";

const A = "file-a" as FileId;
const B = "file-b" as FileId;

const source = (
  fileId: FileId,
  pageCount: number,
  rotations: number[] = [],
  contentKey = "v1",
  sizes: { width: number; height: number }[] = [],
): TrackSource => ({
  fileId,
  name: `${fileId}.pdf`,
  pageCount,
  rotations: Array.from({ length: pageCount }, (_, i) => rotations[i] ?? 0),
  sizes: Array.from(
    { length: pageCount },
    (_, i) => sizes[i] ?? { width: 0, height: 0 },
  ),
  contentKey,
});

const sync = (state: TrackEditorState, sources: TrackSource[]) =>
  trackEditorReducer(state, { type: "sync", sources });

const pagesOf = (state: TrackEditorState, fileId: FileId) =>
  state.present.tracks[fileId]?.pages ?? [];

const ids = (state: TrackEditorState, fileId: FileId) =>
  pagesOf(state, fileId).map((p) =>
    isSourcePage(p) ? `${p.sourceFileId}:${p.sourcePageNumber}` : "blank",
  );

/** Two files: A with 3 pages (middle one pre-rotated 90), B with 2. */
function twoTracks(): TrackEditorState {
  return sync(initialTrackEditorState, [
    source(A, 3, [0, 90, 0]),
    source(B, 2),
  ]);
}

describe("trackEditorReducer sync", () => {
  it("expands each file into its own track and seeds source rotations", () => {
    const state = twoTracks();
    expect(state.present.order).toEqual([A, B]);
    expect(pagesOf(state, A).map((p) => p.rotation)).toEqual([0, 90, 0]);
    expect(pagesOf(state, B)).toHaveLength(2);
    expect(changedTrackIds(state)).toEqual([]);
  });

  it("keeps pending edits and their dirty state when another file opens", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, A)[0].id],
    });
    expect(changedTrackIds(state)).toEqual([A]);

    const C = "file-c" as FileId;
    state = sync(state, [source(A, 3, [0, 90, 0]), source(B, 2), source(C, 1)]);

    expect(pagesOf(state, A)).toHaveLength(2);
    // Re-baselining everything here would mark the pending delete as saved.
    expect(changedTrackIds(state)).toEqual([A]);
  });

  it("rebuilds a track whose underlying file changed, discarding its edits", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, A)[0].id],
    });
    state = sync(state, [source(A, 5), source(B, 2)]);

    expect(pagesOf(state, A)).toHaveLength(5);
    expect(changedTrackIds(state)).toEqual([]);
  });

  it("rebuilds a track whose bytes were replaced with the same page layout", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, A)[0].id],
    });
    const keysOf = (current: TrackEditorState) =>
      pagesOf(current, A).filter(isSourcePage).map(sourcePageKey);
    const [staleKey] = keysOf(state);

    state = sync(state, [source(A, 3, [0, 90, 0], "v2"), source(B, 2)]);

    expect(pagesOf(state, A)).toHaveLength(3);
    expect(changedTrackIds(state)).toEqual([]);
    expect(state.past).toEqual([]);
    // A thumbnail cached for the old bytes must not be served for the new ones.
    expect(keysOf(state)).not.toContain(staleKey);
  });

  it("voids the edits of every track sharing pages with a replaced file", () => {
    const C = "file-c" as FileId;
    let state = sync(initialTrackEditorState, [
      source(A, 3),
      source(B, 2),
      source(C, 2),
    ]);
    state = trackEditorReducer(state, {
      type: "move",
      pageIds: [pagesOf(state, A)[0].id],
      targetFileId: B,
      beforePageId: null,
    });
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, C)[0].id],
    });

    state = sync(state, [source(A, 3, [], "v2"), source(B, 2), source(C, 2)]);

    // The page moved out of A goes home rather than vanishing or duplicating.
    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`, `${A}:3`]);
    expect(ids(state, B)).toEqual([`${B}:1`, `${B}:2`]);
    expect(changedTrackIds(state)).toEqual([C]);
  });

  it("drops a split of a replaced file, returning its pages", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "split",
      fileId: A,
      startPageId: pagesOf(state, A)[1].id,
    });
    expect(state.present.order).toHaveLength(3);

    state = sync(state, [source(A, 3, [0, 90, 0], "v2"), source(B, 2)]);

    expect(state.present.order).toEqual([A, B]);
    expect(pagesOf(state, A)).toHaveLength(3);
  });

  it("drops pages sourced from a file that is no longer open", () => {
    let state = twoTracks();
    const moved = pagesOf(state, B).map((p) => p.id);
    state = trackEditorReducer(state, {
      type: "move",
      pageIds: moved,
      targetFileId: A,
      beforePageId: null,
    });
    expect(pagesOf(state, A)).toHaveLength(5);

    state = sync(state, [source(A, 3, [0, 90, 0])]);

    expect(state.present.order).toEqual([A]);
    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`, `${A}:3`]);
  });
});

describe("trackEditorReducer operations", () => {
  it("rotates only the given pages, normalising past a full turn", () => {
    let state = twoTracks();
    const [first, second] = pagesOf(state, A);
    state = trackEditorReducer(state, {
      type: "rotate",
      pageIds: [first.id, second.id],
      delta: 270,
    });
    expect(pagesOf(state, A).map((p) => p.rotation)).toEqual([270, 0, 0]);
  });

  it("moves a selection into another track, preserving its order", () => {
    let state = twoTracks();
    const [a1, , a3] = pagesOf(state, A);
    const b2 = pagesOf(state, B)[1];

    state = trackEditorReducer(state, {
      type: "move",
      pageIds: [a3.id, a1.id],
      targetFileId: B,
      beforePageId: b2.id,
    });

    // Order follows the workspace, not the order the ids were passed in.
    expect(ids(state, B)).toEqual([`${B}:1`, `${A}:1`, `${A}:3`, `${B}:2`]);
    expect(ids(state, A)).toEqual([`${A}:2`]);
    expect(changedTrackIds(state)).toEqual([A, B]);
  });

  it("reorders within a track when the anchor is the moved page itself", () => {
    let state = twoTracks();
    const before = trackSignature(pagesOf(state, A));
    const [a1] = pagesOf(state, A);

    state = trackEditorReducer(state, {
      type: "move",
      pageIds: [a1.id],
      targetFileId: A,
      beforePageId: a1.id,
    });

    // A no-op drop must not register as an edit or fill the undo stack.
    expect(trackSignature(pagesOf(state, A))).toEqual(before);
    expect(state.past).toHaveLength(0);
    expect(changedTrackIds(state)).toEqual([]);
  });

  it("shifts a page one place within its track, stopping at either end", () => {
    let state = twoTracks();
    const [a1] = pagesOf(state, A);
    state = trackEditorReducer(state, {
      type: "shiftPage",
      pageId: a1.id,
      by: 1,
    });
    expect(ids(state, A)).toEqual([`${A}:2`, `${A}:1`, `${A}:3`]);
    expect(changedTrackIds(state)).toEqual([A]);

    state = trackEditorReducer(state, {
      type: "shiftPage",
      pageId: a1.id,
      by: -1,
    });
    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`, `${A}:3`]);

    const atStart = trackEditorReducer(state, {
      type: "shiftPage",
      pageId: a1.id,
      by: -1,
    });
    expect(atStart).toBe(state);
  });

  it("appends when the anchor is null", () => {
    let state = twoTracks();
    const [a1] = pagesOf(state, A);
    state = trackEditorReducer(state, {
      type: "move",
      pageIds: [a1.id],
      targetFileId: A,
      beforePageId: null,
    });
    expect(ids(state, A)).toEqual([`${A}:2`, `${A}:3`, `${A}:1`]);
  });

  it("empties a track without removing it, so save can close the file", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: pagesOf(state, B).map((p) => p.id),
    });
    expect(state.present.order).toContain(B);
    expect(pagesOf(state, B)).toEqual([]);
    expect(changedTrackIds(state)).toEqual([B]);
  });
});

describe("trackEditorReducer split", () => {
  it("splits a track in two, the new one sourced from the original", () => {
    let state = twoTracks();
    const a2 = pagesOf(state, A)[1];
    state = trackEditorReducer(state, {
      type: "split",
      fileId: A,
      startPageId: a2.id,
    });

    // The new track is inserted right after the one it came from.
    const newId = state.present.order[1];
    expect(state.present.order).toEqual([A, newId, B]);
    expect(pagesOf(state, A)).toHaveLength(1);
    expect(ids(state, newId)).toEqual([`${A}:2`, `${A}:3`]);
    expect(state.present.tracks[newId]?.isNew).toBe(true);
    // Both the shortened original and the new split are pending.
    expect(changedTrackIds(state)).toContain(A);
    expect(changedTrackIds(state)).toContain(newId);
  });

  it("ignores a split before the first page", () => {
    const state = twoTracks();
    const a1 = pagesOf(state, A)[0];
    const next = trackEditorReducer(state, {
      type: "split",
      fileId: A,
      startPageId: a1.id,
    });
    expect(next).toBe(state);
  });

  it("is undoable", () => {
    let state = twoTracks();
    const a2 = pagesOf(state, A)[1];
    state = trackEditorReducer(state, {
      type: "split",
      fileId: A,
      startPageId: a2.id,
    });
    expect(state.present.order).toHaveLength(3);

    state = trackEditorReducer(state, { type: "undo" });
    expect(state.present.order).toEqual([A, B]);
    expect(pagesOf(state, A)).toHaveLength(3);
  });

  it("keeps the split through a sync, and drops it on request", () => {
    let state = twoTracks();
    const a2 = pagesOf(state, A)[1];
    state = trackEditorReducer(state, {
      type: "split",
      fileId: A,
      startPageId: a2.id,
    });
    const newId = state.present.order[1];

    const C = "file-c" as FileId;
    state = sync(state, [source(A, 3, [0, 90, 0]), source(B, 2), source(C, 1)]);
    // The split is not derived from a file, so a sync leaves it in place.
    expect(state.present.order).toContain(newId);
    expect(ids(state, newId)).toEqual([`${A}:2`, `${A}:3`]);

    state = trackEditorReducer(state, { type: "dropTracks", fileIds: [newId] });
    expect(state.present.order).not.toContain(newId);
  });
});

describe("trackEditorReducer splitAfterSelected", () => {
  it("cuts a track after each selected page, the tails becoming new tracks", () => {
    let state = twoTracks();
    const [a1, a2] = pagesOf(state, A);
    state = trackEditorReducer(state, {
      type: "splitAfterSelected",
      pageIds: [a1.id, a2.id],
    });

    const [, new1, new2] = state.present.order;
    expect(state.present.order).toEqual([A, new1, new2, B]);
    expect(ids(state, A)).toEqual([`${A}:1`]);
    expect(ids(state, new1)).toEqual([`${A}:2`]);
    expect(ids(state, new2)).toEqual([`${A}:3`]);
    expect(state.present.tracks[new1]?.isNew).toBe(true);
    expect(state.present.tracks[new2]?.isNew).toBe(true);
    // B held no selected page, so it is untouched.
    expect(ids(state, B)).toEqual([`${B}:1`, `${B}:2`]);
  });

  it("ignores a selected last page, which would only make an empty tail", () => {
    const state = twoTracks();
    const a3 = pagesOf(state, A)[2];
    const next = trackEditorReducer(state, {
      type: "splitAfterSelected",
      pageIds: [a3.id],
    });
    expect(next).toBe(state);
  });
});

describe("trackEditorReducer reconcileAfterSave", () => {
  it("slots a saved split's new file back beside its source, not at the end", () => {
    const C = "file-c" as FileId;
    const BNew = "file-b2" as FileId;
    const Split = "file-split" as FileId;

    // Three files; split B so a synthetic track sits right after it.
    let state = sync(initialTrackEditorState, [
      source(A, 2),
      source(B, 3),
      source(C, 1),
    ]);
    const b2 = pagesOf(state, B)[1];
    state = trackEditorReducer(state, {
      type: "split",
      fileId: B,
      startPageId: b2.id,
    });
    const splitId = state.present.order[2];
    expect(state.present.order).toEqual([A, B, splitId, C]);

    // Saving versions B (new id) and writes the split to its own file; the
    // editor is handed the order those new files should land in.
    state = trackEditorReducer(state, {
      type: "reconcileAfterSave",
      dropTrackIds: [splitId],
      order: [A, BNew, Split, C],
    });

    // The new files arrive: B is gone, BNew and Split are fresh sources.
    state = sync(state, [
      source(A, 2),
      source(BNew, 1),
      source(Split, 2),
      source(C, 1),
    ]);

    expect(state.present.order).toEqual([A, BNew, Split, C]);
    expect(state.pendingOrder).toBeNull();
  });
});

describe("trackEditorReducer revert", () => {
  it("reverts a file's track and every track it swapped pages with, keeping the rest", () => {
    const C = "file-c" as FileId;
    let state = sync(initialTrackEditorState, [
      source(A, 3),
      source(B, 2),
      source(C, 2),
    ]);
    state = trackEditorReducer(state, {
      type: "move",
      pageIds: [pagesOf(state, A)[0].id],
      targetFileId: B,
      beforePageId: null,
    });
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, C)[0].id],
    });

    state = trackEditorReducer(state, { type: "revert", fileIds: [A] });

    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`, `${A}:3`]);
    expect(ids(state, B)).toEqual([`${B}:1`, `${B}:2`]);
    expect(changedTrackIds(state)).toEqual([C]);
    expect(state.past).toEqual([]);
  });

  it("drops a split of the reverted file, returning its pages", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "split",
      fileId: A,
      startPageId: pagesOf(state, A)[1].id,
    });

    state = trackEditorReducer(state, { type: "revert", fileIds: [A] });

    expect(state.present.order).toEqual([A, B]);
    expect(pagesOf(state, A)).toHaveLength(3);
    expect(changedTrackIds(state)).toEqual([]);
  });
});

describe("trackEditorReducer insertBlank", () => {
  const LETTER = { width: 612, height: 792 };
  const LANDSCAPE = { width: 842, height: 595 };

  it("sizes and turns a blank page like the page before it", () => {
    let state = sync(initialTrackEditorState, [
      source(A, 2, [0, 90], "v1", [LETTER, LANDSCAPE]),
    ]);
    const [, a2] = pagesOf(state, A);
    state = trackEditorReducer(state, {
      type: "insertBlank",
      fileId: A,
      beforePageId: null,
    });

    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`, "blank"]);
    const blank = pagesOf(state, A)[2];
    expect(blank).toMatchObject({ kind: "blank", rotation: 90, ...LANDSCAPE });
    expect(blank.id).not.toBe(a2.id);
    expect(changedTrackIds(state)).toEqual([A]);

    state = trackEditorReducer(state, { type: "undo" });
    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`]);
  });

  it("copies the page after it when inserted at the start", () => {
    let state = sync(initialTrackEditorState, [
      source(A, 2, [0, 0], "v1", [LETTER, LANDSCAPE]),
    ]);
    state = trackEditorReducer(state, {
      type: "insertBlank",
      fileId: A,
      beforePageId: pagesOf(state, A)[0].id,
    });

    expect(ids(state, A)).toEqual(["blank", `${A}:1`, `${A}:2`]);
    expect(pagesOf(state, A)[0]).toMatchObject(LETTER);
  });

  it("falls back to A4 when the neighbour's size is unknown", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "insertBlank",
      fileId: A,
      beforePageId: pagesOf(state, A)[1].id,
    });

    const blank = pagesOf(state, A)[1];
    expect(blank.width).toBeCloseTo(595.28);
    expect(blank.height).toBeCloseTo(841.89);
  });

  it("gives every blank page its own id", () => {
    let state = twoTracks();
    for (let i = 0; i < 2; i++) {
      state = trackEditorReducer(state, {
        type: "insertBlank",
        fileId: A,
        beforePageId: null,
      });
    }
    const blanks = pagesOf(state, A).filter((p) => !isSourcePage(p));
    expect(new Set(blanks.map((p) => p.id)).size).toBe(2);
  });

  it("adds a blank after each given page, across tracks, as one undo step", () => {
    const LANDSCAPE = { width: 842, height: 595 };
    let state = sync(initialTrackEditorState, [
      source(A, 3, [0, 90, 0], "v1", [
        { width: 0, height: 0 },
        LANDSCAPE,
        { width: 0, height: 0 },
      ]),
      source(B, 2),
    ]);
    const [, a2, a3] = pagesOf(state, A);
    const [b1] = pagesOf(state, B);
    state = trackEditorReducer(state, {
      type: "insertBlankAfter",
      pageIds: [a2.id, a3.id, b1.id],
    });

    expect(ids(state, A)).toEqual([
      `${A}:1`,
      `${A}:2`,
      "blank",
      `${A}:3`,
      "blank",
    ]);
    expect(ids(state, B)).toEqual([`${B}:1`, "blank", `${B}:2`]);
    expect(pagesOf(state, A)[2]).toMatchObject({ rotation: 90, ...LANDSCAPE });
    const blanks = [...pagesOf(state, A), ...pagesOf(state, B)].filter(
      (p) => !isSourcePage(p),
    );
    expect(new Set(blanks.map((p) => p.id)).size).toBe(3);

    state = trackEditorReducer(state, { type: "undo" });
    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`, `${A}:3`]);
    expect(ids(state, B)).toEqual([`${B}:1`, `${B}:2`]);
  });

  it("keeps a bulk duplicate in selection order after the block", () => {
    let state = twoTracks();
    const selected = pagesOf(state, A).slice(0, 3);
    state = trackEditorReducer(state, {
      type: "duplicate",
      pageIds: selected.map((page) => page.id),
    });

    expect(ids(state, A)).toEqual([
      `${A}:1`,
      `${A}:2`,
      `${A}:3`,
      `${A}:1`,
      `${A}:2`,
      `${A}:3`,
    ]);
  });

  it("puts a copy after each given page, across tracks, as one undo step", () => {
    let state = twoTracks();
    const [a1, a2] = pagesOf(state, A);
    const [b1] = pagesOf(state, B);
    state = trackEditorReducer(state, {
      type: "insertBlankAfter",
      pageIds: [a1.id],
    });
    const blank = pagesOf(state, A)[1];
    state = trackEditorReducer(state, {
      type: "duplicate",
      pageIds: [a2.id, blank.id, b1.id],
    });

    expect(ids(state, A)).toEqual([
      `${A}:1`,
      "blank",
      `${A}:2`,
      "blank",
      `${A}:2`,
      `${A}:3`,
    ]);
    expect(ids(state, B)).toEqual([`${B}:1`, `${B}:1`, `${B}:2`]);
    expect(pagesOf(state, A)[4]).toMatchObject({ rotation: 90 });
    const allIds = [...pagesOf(state, A), ...pagesOf(state, B)].map(
      (p) => p.id,
    );
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(changedTrackIds(state)).toEqual([A, B]);

    state = trackEditorReducer(state, { type: "undo" });
    expect(ids(state, A)).toEqual([`${A}:1`, "blank", `${A}:2`, `${A}:3`]);
    expect(ids(state, B)).toEqual([`${B}:1`, `${B}:2`]);
  });

  it("survives its neighbour's file closing", () => {
    let state = twoTracks();
    const b1 = pagesOf(state, B)[0];
    state = trackEditorReducer(state, {
      type: "move",
      pageIds: [b1.id],
      targetFileId: A,
      beforePageId: null,
    });
    state = trackEditorReducer(state, {
      type: "insertBlank",
      fileId: A,
      beforePageId: null,
    });

    state = sync(state, [source(A, 3, [0, 90, 0])]);

    expect(ids(state, A)).toEqual([`${A}:1`, `${A}:2`, `${A}:3`, "blank"]);
  });
});

describe("trackEditorReducer history", () => {
  it("undoes and redoes an edit, restoring dirty state each way", () => {
    let state = twoTracks();
    const original = trackSignature(pagesOf(state, A));
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, A)[1].id],
    });

    state = trackEditorReducer(state, { type: "undo" });
    expect(trackSignature(pagesOf(state, A))).toEqual(original);
    expect(changedTrackIds(state)).toEqual([]);

    state = trackEditorReducer(state, { type: "redo" });
    expect(pagesOf(state, A)).toHaveLength(2);
    expect(changedTrackIds(state)).toEqual([A]);
  });

  it("keeps history when tracks are merely reordered", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, A)[0].id],
    });
    expect(state.past).toHaveLength(1);

    state = trackEditorReducer(state, {
      type: "reorderTrack",
      sourceId: B,
      beforeId: A,
    });

    expect(state.present.order).toEqual([B, A]);
    expect(state.past).toHaveLength(1);
    // The pending delete survives the reorder rather than being re-baselined.
    expect(pagesOf(state, A)).toHaveLength(2);
    expect(changedTrackIds(state)).toEqual([A]);

    state = trackEditorReducer(state, { type: "undo" });
    expect(pagesOf(state, A)).toHaveLength(3);
  });

  it("clears history on a file-set change, since undo could revive dead pages", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "delete",
      pageIds: [pagesOf(state, A)[0].id],
    });
    expect(state.past).toHaveLength(1);

    state = sync(state, [source(A, 3, [0, 90, 0])]);
    expect(state.past).toHaveLength(0);
    expect(state.future).toHaveLength(0);
  });

  it("resets back to the last saved baseline", () => {
    let state = twoTracks();
    const original = trackSignature(pagesOf(state, A));
    state = trackEditorReducer(state, {
      type: "rotate",
      pageIds: pagesOf(state, A).map((p) => p.id),
      delta: 90,
    });
    state = trackEditorReducer(state, { type: "reset" });
    expect(trackSignature(pagesOf(state, A))).toEqual(original);
  });
});

describe("trackEditorReducer renameTrack", () => {
  it("renames without dirtying the track or leaving the old name in history", () => {
    const rotated = trackEditorReducer(twoTracks(), {
      type: "rotate",
      pageIds: [pagesOf(twoTracks(), A)[0].id],
      delta: 90,
    });
    const renamed = trackEditorReducer(rotated, {
      type: "renameTrack",
      fileId: A,
      name: "renamed.pdf",
    });
    expect(renamed.present.tracks[A].name).toBe("renamed.pdf");
    expect(changedTrackIds(renamed)).toEqual(changedTrackIds(rotated));

    const undone = trackEditorReducer(renamed, { type: "undo" });
    expect(undone.present.tracks[A].name).toBe("renamed.pdf");
  });

  it("is a no-op for an unknown track or an unchanged name", () => {
    const state = twoTracks();
    expect(
      trackEditorReducer(state, {
        type: "renameTrack",
        fileId: "missing" as FileId,
        name: "x.pdf",
      }),
    ).toBe(state);
    expect(
      trackEditorReducer(state, {
        type: "renameTrack",
        fileId: A,
        name: `${A}.pdf`,
      }),
    ).toBe(state);
  });
});

describe("trackEditorReducer crop", () => {
  const half = { x: 0, y: 0, width: 0.5, height: 1 };

  it("sets and clears a page's crop as undoable edits that mark the track changed", () => {
    let state = twoTracks();
    const first = pagesOf(state, A)[0].id;
    state = trackEditorReducer(state, {
      type: "crop",
      crops: [{ pageId: first, crop: half }],
    });
    expect(pagesOf(state, A)[0].crop).toEqual(half);
    expect(changedTrackIds(state)).toEqual([A]);

    state = trackEditorReducer(state, {
      type: "crop",
      crops: [{ pageId: first, crop: null }],
    });
    expect(pagesOf(state, A)[0]).not.toHaveProperty("crop");
    expect(changedTrackIds(state)).toEqual([]);

    state = trackEditorReducer(state, { type: "undo" });
    expect(pagesOf(state, A)[0].crop).toEqual(half);
  });

  it("crops every listed source page in one step and skips blank pages", () => {
    let state = twoTracks();
    state = trackEditorReducer(state, {
      type: "insertBlank",
      fileId: A,
      beforePageId: null,
    });
    const pages = pagesOf(state, A);
    state = trackEditorReducer(state, {
      type: "crop",
      crops: pages.map((page) => ({ pageId: page.id, crop: half })),
    });
    for (const page of pagesOf(state, A)) {
      if (page.kind === "blank") expect(page).not.toHaveProperty("crop");
      else expect(page.crop).toEqual(half);
    }
    state = trackEditorReducer(state, { type: "undo" });
    expect(pagesOf(state, A).some((page) => page.crop)).toBe(false);
  });

  it("gives each page an on-screen crop in its own frame", () => {
    let state = sync(initialTrackEditorState, [source(A, 2, [0, 90])]);
    const [upright, turned] = pagesOf(state, A);
    // The bottom fifth, as both pages look on screen.
    const seen = { x: 0, y: 0, width: 1, height: 0.8 };
    state = trackEditorReducer(state, {
      type: "cropAsSeen",
      pageIds: [upright.id, turned.id],
      crop: { crop: seen, size: { width: 0, height: 0 } },
    });
    const [croppedUpright, croppedTurned] = pagesOf(state, A);
    expect(croppedUpright.crop).toEqual(seen);
    // Shown turned clockwise, the on-screen bottom is the page's own right.
    expect(croppedTurned.crop?.x).toBeCloseTo(0);
    expect(croppedTurned.crop?.y).toBeCloseTo(0);
    expect(croppedTurned.crop?.width).toBeCloseTo(0.8);
    expect(croppedTurned.crop?.height).toBeCloseTo(1);
  });

  it("cuts the same distance in points off pages of other sizes", () => {
    const LETTER = { width: 612, height: 792 };
    const LEGAL = { width: 612, height: 1008 };
    let state = sync(initialTrackEditorState, [
      source(A, 3, [0, 0, 90], "v1", [LETTER, LEGAL, LETTER]),
    ]);
    const [letter, legal, turned] = pagesOf(state, A);
    // 79.2pt off the bottom of the Letter page, as seen.
    state = trackEditorReducer(state, {
      type: "cropAsSeen",
      pageIds: [letter.id, legal.id, turned.id],
      crop: { crop: { x: 0, y: 0, width: 1, height: 0.9 }, size: LETTER },
    });
    const [croppedLetter, croppedLegal, croppedTurned] = pagesOf(state, A);
    expect(croppedLetter.crop?.height).toBeCloseTo(0.9);
    expect(croppedLegal.crop?.height).toBeCloseTo(1 - 79.2 / 1008);
    // Shown turned, its on-screen bottom is its own right edge, 612pt across.
    expect(croppedTurned.crop?.width).toBeCloseTo(1 - 79.2 / 612);
    expect(croppedTurned.crop?.height).toBeCloseTo(1);
  });

  it("ignores a crop that changes nothing", () => {
    const state = twoTracks();
    const next = trackEditorReducer(state, {
      type: "crop",
      crops: [{ pageId: pagesOf(state, A)[0].id, crop: null }],
    });
    expect(next).toBe(state);
  });

  it("ignores a crop that differs only by rounding", () => {
    let state = twoTracks();
    const page = pagesOf(state, A)[0].id;
    state = trackEditorReducer(state, {
      type: "crop",
      crops: [
        { pageId: page, crop: { x: 0.1, y: 0.08, width: 0.8, height: 0.29 } },
      ],
    });
    const next = trackEditorReducer(state, {
      type: "crop",
      crops: [
        {
          pageId: page,
          crop: { x: 0.1, y: 0.0799999999999998, width: 0.8, height: 0.29 },
        },
      ],
    });
    expect(next).toBe(state);
  });

  it("carries the crop onto a duplicate", () => {
    let state = twoTracks();
    const first = pagesOf(state, A)[0].id;
    state = trackEditorReducer(state, {
      type: "crop",
      crops: [{ pageId: first, crop: half }],
    });
    state = trackEditorReducer(state, { type: "duplicate", pageIds: [first] });
    expect(pagesOf(state, A)[1].crop).toEqual(half);
  });

  it("counts a crop in the track signature", () => {
    const [page] = pagesOf(twoTracks(), A);
    expect(trackSignature([page])).not.toBe(
      trackSignature([{ ...page, crop: half }]),
    );
  });
});
