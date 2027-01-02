import { describe, expect, it } from "vitest";
import { fittedPageHeight } from "@editor/components/pageTracks/hooks/useSharpTileImage";

describe("fittedPageHeight", () => {
  it("fills a tall tile's width, past the thumbnail's own size", () => {
    // A 612 x 792 scale-1 thumbnail in a tile zoomed to 900 x 1500.
    expect(
      fittedPageHeight(
        { width: 900, height: 1500 },
        { width: 612, height: 792 },
      ),
    ).toBeCloseTo(1164.7, 1);
  });

  it("fills a wide tile's height", () => {
    expect(
      fittedPageHeight(
        { width: 2000, height: 1000 },
        { width: 612, height: 792 },
      ),
    ).toBe(1000);
  });

  it("is 0 before the image has loaded", () => {
    expect(
      fittedPageHeight({ width: 900, height: 1500 }, { width: 0, height: 0 }),
    ).toBe(0);
  });
});
