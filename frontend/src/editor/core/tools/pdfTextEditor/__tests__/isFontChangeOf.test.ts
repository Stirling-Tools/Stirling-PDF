import { describe, expect, it } from "vitest";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import {
  isFontChangeOf,
  SetFontFamilyCommand,
} from "@editor/tools/pdfTextEditor/commands/SetFontFamilyCommand";
import { SetLockCommand } from "@editor/tools/pdfTextEditor/commands/SetLockCommand";

// Add text folds only the new box's font change into its undo step.
describe("isFontChangeOf", () => {
  const fontChange = new SetFontFamilyCommand({
    pageIndex: 0,
    runId: "new",
    nextFamily: "Georgia",
  });

  it("claims a font change of the run", () => {
    expect(isFontChangeOf(fontChange, "new")).toBe(true);
  });

  it("does not claim a font change of another run", () => {
    expect(isFontChangeOf(fontChange, "other")).toBe(false);
  });

  it("does not claim a lock made while the font loaded", () => {
    const lock = new SetLockCommand({
      pageIndex: 0,
      runId: "new",
      locked: true,
    });
    expect(isFontChangeOf(lock, "new")).toBe(false);
  });

  it("does not claim a group that holds a font change among other edits", () => {
    const lock = new SetLockCommand({
      pageIndex: 0,
      runId: "new",
      locked: true,
    });
    expect(
      isFontChangeOf(new CompositeCommand([fontChange, lock]), "new"),
    ).toBe(false);
  });
});
