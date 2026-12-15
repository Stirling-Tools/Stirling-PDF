import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";

function makeCmd(type = "test") {
  const apply = vi.fn();
  const revert = vi.fn();
  const cmd: Command = { type, apply, revert };
  return { cmd, apply, revert };
}

const fakeDoc = {} as unknown as EditorDocument;

describe("HistoryStack", () => {
  it("starts empty and reports neither undo nor redo", () => {
    const h = new HistoryStack();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.size()).toEqual({ undo: 0, redo: 0 });
  });

  it("execute applies and pushes onto the undo stack", () => {
    const h = new HistoryStack();
    const { cmd, apply } = makeCmd();
    h.execute(cmd, fakeDoc);
    expect(apply).toHaveBeenCalledOnce();
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);
  });

  it("undo reverts the most recent command and moves it to redo", () => {
    const h = new HistoryStack();
    const { cmd, revert } = makeCmd();
    h.execute(cmd, fakeDoc);
    const popped = h.undo(fakeDoc);
    expect(popped).toBe(cmd);
    expect(revert).toHaveBeenCalledOnce();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(true);
  });

  it("redo re-applies and shifts back to undo", () => {
    const h = new HistoryStack();
    const { cmd, apply } = makeCmd();
    h.execute(cmd, fakeDoc);
    h.undo(fakeDoc);
    const popped = h.redo(fakeDoc);
    expect(popped).toBe(cmd);
    // apply was called once on execute and once on redo.
    expect(apply).toHaveBeenCalledTimes(2);
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);
  });

  it("a new execute after undo discards the redo stack", () => {
    const h = new HistoryStack();
    const a = makeCmd("a");
    const b = makeCmd("b");
    h.execute(a.cmd, fakeDoc);
    h.undo(fakeDoc);
    expect(h.canRedo).toBe(true);
    h.execute(b.cmd, fakeDoc);
    expect(h.canRedo).toBe(false);
  });

  it("undo on an empty stack is a no-op and returns null", () => {
    const h = new HistoryStack();
    expect(h.undo(fakeDoc)).toBeNull();
  });

  it("clear empties both stacks", () => {
    const h = new HistoryStack();
    h.execute(makeCmd("a").cmd, fakeDoc);
    h.execute(makeCmd("b").cmd, fakeDoc);
    h.clear();
    expect(h.size()).toEqual({ undo: 0, redo: 0 });
  });

  it("enforces the configured limit by dropping the oldest entry", () => {
    const h = new HistoryStack(3);
    h.execute(makeCmd("a").cmd, fakeDoc);
    h.execute(makeCmd("b").cmd, fakeDoc);
    h.execute(makeCmd("c").cmd, fakeDoc);
    h.execute(makeCmd("d").cmd, fakeDoc);
    expect(h.size().undo).toBe(3);
  });
});

// Coalescing is what decides how much one Ctrl+Z reverts, and until now it was
// only ever exercised through the browser suite.
describe("HistoryStack coalescing", () => {
  /** A command that groups with others sharing `key`. */
  function keyed(key: string | null, opts: { ignoresWindow?: boolean } = {}) {
    const { cmd, apply, revert } = makeCmd("keyed");
    const full: Command = {
      ...cmd,
      apply,
      revert,
      coalesceKey: () => key,
      ...(opts.ignoresWindow ? { coalesceIgnoresTimeWindow: () => true } : {}),
    };
    return full;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("groups same-key commands inside the 600ms window into one undo step", () => {
    const h = new HistoryStack();
    h.execute(keyed("run:1"), fakeDoc);
    vi.advanceTimersByTime(300);
    h.execute(keyed("run:1"), fakeDoc);
    expect(h.size().undo).toBe(1);
  });

  it("starts a new undo step once the window has elapsed", () => {
    const h = new HistoryStack();
    h.execute(keyed("run:1"), fakeDoc);
    vi.advanceTimersByTime(601);
    h.execute(keyed("run:1"), fakeDoc);
    expect(h.size().undo).toBe(2);
  });

  it("never groups commands with different keys", () => {
    const h = new HistoryStack();
    h.execute(keyed("run:1"), fakeDoc);
    h.execute(keyed("run:2"), fakeDoc);
    expect(h.size().undo).toBe(2);
  });

  it("never groups commands that opt out of coalescing", () => {
    const h = new HistoryStack();
    h.execute(keyed(null), fakeDoc);
    h.execute(keyed(null), fakeDoc);
    expect(h.size().undo).toBe(2);
  });

  it("coalesceIgnoresTimeWindow groups however long the gap was", () => {
    const h = new HistoryStack();
    h.execute(keyed("run:1"), fakeDoc);
    vi.advanceTimersByTime(60_000);
    h.execute(keyed("run:1", { ignoresWindow: true }), fakeDoc);
    expect(h.size().undo).toBe(1);
  });

  it("hands the hook the previous command, unwrapped from its group", () => {
    const h = new HistoryStack();
    const first = keyed("run:1");
    const second = keyed("run:1");
    h.execute(first, fakeDoc);
    h.execute(second, fakeDoc);
    expect(h.size().undo).toBe(1); // first+second are now a CompositeCommand

    const seen: Array<Command | null> = [];
    const third: Command = {
      ...keyed("run:1"),
      coalesceIgnoresTimeWindow: (previous: Command | null) => {
        seen.push(previous);
        return true;
      },
    };
    vi.advanceTimersByTime(60_000);
    h.execute(third, fakeDoc);
    // The group's most recent child, not the CompositeCommand wrapper.
    expect(seen).toEqual([second]);
  });

  it("passes null to the hook when the undo stack is empty", () => {
    const h = new HistoryStack();
    const seen: Array<Command | null> = [];
    h.execute(
      {
        ...keyed("run:1"),
        coalesceIgnoresTimeWindow: (previous: Command | null) => {
          seen.push(previous);
          return false;
        },
      },
      fakeDoc,
    );
    expect(seen).toEqual([null]);
  });

  it("does not charge a command's own apply() time to the idle window", () => {
    const h = new HistoryStack();
    h.execute(keyed("run:1"), fakeDoc);
    vi.advanceTimersByTime(300);
    // A slow command: 500ms of PDFium/render work inside apply().
    const slow: Command = {
      type: "slow",
      apply: () => vi.advanceTimersByTime(500),
      revert: () => {},
      coalesceKey: () => "run:1",
    };
    h.execute(slow, fakeDoc);
    expect(h.size().undo).toBe(1);
  });

  it("undo ends the burst so the next edit cannot rejoin the step below", () => {
    const h = new HistoryStack();
    h.execute(keyed("run:1"), fakeDoc);
    vi.advanceTimersByTime(700);
    h.execute(keyed("run:1"), fakeDoc);
    expect(h.size().undo).toBe(2);
    h.undo(fakeDoc);
    expect(h.size().undo).toBe(1);
    // Immediately after the undo, so inside the window - but the burst was
    // ended, so this must not merge into the step that is still on the stack.
    h.execute(keyed("run:1"), fakeDoc);
    expect(h.size().undo).toBe(2);
  });

  it("breakCoalescing splits an otherwise groupable pair", () => {
    const h = new HistoryStack();
    h.execute(keyed("run:1"), fakeDoc);
    h.breakCoalescing();
    h.execute(keyed("run:1"), fakeDoc);
    expect(h.size().undo).toBe(2);
  });

  it("foldTopInto joins the top step into the step holding the command", () => {
    const h = new HistoryStack();
    const before = makeCmd("before");
    const insert = makeCmd("insert");
    const font = makeCmd("font");
    h.execute(before.cmd, fakeDoc);
    h.execute(insert.cmd, fakeDoc);
    h.execute(font.cmd, fakeDoc);
    expect(h.foldTopInto(insert.cmd, font.cmd)).toBe(true);
    expect(h.size().undo).toBe(2);
    h.undo(fakeDoc);
    expect(font.revert).toHaveBeenCalledOnce();
    expect(insert.revert).toHaveBeenCalledOnce();
    expect(before.revert).not.toHaveBeenCalled();
  });

  it("foldTopInto keeps an edit made in between as its own step", () => {
    const h = new HistoryStack();
    const insert = makeCmd("insert");
    const other = makeCmd("other");
    const font = makeCmd("font");
    h.execute(insert.cmd, fakeDoc);
    h.execute(other.cmd, fakeDoc);
    h.execute(font.cmd, fakeDoc);
    expect(h.foldTopInto(insert.cmd, font.cmd)).toBe(false);
    expect(h.size().undo).toBe(3);
  });

  it("foldTopInto keeps a top step that is not the given one, such as a lock or another font pick", () => {
    const h = new HistoryStack();
    const insert = makeCmd("insert");
    const initialFont = makeCmd("font");
    const laterPick = makeCmd("pick");
    h.execute(insert.cmd, fakeDoc);
    h.execute(laterPick.cmd, fakeDoc);
    expect(h.foldTopInto(insert.cmd, initialFont.cmd)).toBe(false);
    expect(h.size().undo).toBe(2);
    h.undo(fakeDoc);
    expect(laterPick.revert).toHaveBeenCalledOnce();
    expect(insert.revert).not.toHaveBeenCalled();
  });

  it("foldTopInto leaves the stack alone once the command was undone", () => {
    const h = new HistoryStack();
    const before = makeCmd("before");
    const insert = makeCmd("insert");
    h.execute(before.cmd, fakeDoc);
    h.execute(insert.cmd, fakeDoc);
    h.undo(fakeDoc);
    expect(h.foldTopInto(insert.cmd, before.cmd)).toBe(false);
    expect(h.size()).toEqual({ undo: 1, redo: 1 });
  });

  it("replayFrom finds a command inside a folded group", () => {
    const h = new HistoryStack();
    const insert = makeCmd("insert");
    const a = makeCmd("a");
    const b = makeCmd("b");
    h.execute(insert.cmd, fakeDoc);
    const group = new CompositeCommand([a.cmd, b.cmd]);
    h.record(group);
    h.foldTopInto(insert.cmd, group);
    expect(h.replayFrom(b.cmd, fakeDoc)).toBe(true);
    expect(b.revert).toHaveBeenCalledOnce();
    expect(b.apply).toHaveBeenCalledOnce();
  });
});
