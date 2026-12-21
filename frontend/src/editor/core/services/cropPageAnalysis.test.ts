import { describe, expect, it } from "vitest";
import { isScanBorder } from "@editor/services/cropPageAnalysis";

const A4 = { width: 595, height: 842 };

describe("isScanBorder", () => {
  it("takes a thin dark strip down the page edge for a scanner's shadow", () => {
    expect(isScanBorder({ x: 0, y: 0, width: 12, height: 842 }, A4)).toBe(true);
    expect(isScanBorder({ x: 0, y: 830, width: 595, height: 12 }, A4)).toBe(
      true,
    );
  });

  it("keeps a full-bleed banner across the top as content", () => {
    expect(isScanBorder({ x: 0, y: 0, width: 595, height: 200 }, A4)).toBe(
      false,
    );
  });

  it("keeps a wide photo that bleeds off one side as content", () => {
    expect(isScanBorder({ x: 0, y: 100, width: 400, height: 500 }, A4)).toBe(
      false,
    );
  });
});
