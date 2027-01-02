// @vitest-environment node
import { describe, expect, test } from "vitest";
import { calculatePDFBounds } from "@editor/utils/cropCoordinates";
import {
  MAX_OVERLAY_PAGES,
  overlayPagePlacement,
  selectOverlayPages,
} from "@editor/utils/cropPageOverlay";

describe("selectOverlayPages", () => {
  test("returns every page for 'all'", () => {
    expect(selectOverlayPages("all", 4)).toEqual([1, 2, 3, 4]);
  });

  test("follows the crop's page selection", () => {
    expect(selectOverlayPages("1,3,5-6", 10)).toEqual([1, 3, 5, 6]);
  });

  test("falls back to every page when the selection matches nothing", () => {
    expect(selectOverlayPages("", 3)).toEqual([1, 2, 3]);
    expect(selectOverlayPages("40-50", 3)).toEqual([1, 2, 3]);
  });

  test("samples long documents evenly, keeping the first and last page", () => {
    const pages = selectOverlayPages("all", 1000);
    expect(pages).toHaveLength(MAX_OVERLAY_PAGES);
    expect(pages[0]).toBe(1);
    expect(pages[pages.length - 1]).toBe(1000);
    expect(new Set(pages).size).toBe(pages.length);
    expect([...pages].sort((a, b) => a - b)).toEqual(pages);
  });

  test("handles tiny limits and empty documents", () => {
    expect(selectOverlayPages("all", 5, 1)).toEqual([1]);
    expect(selectOverlayPages("all", 5, 2)).toEqual([1, 5]);
    expect(selectOverlayPages("all", 0)).toEqual([]);
  });
});

describe("overlayPagePlacement", () => {
  const a4 = calculatePDFBounds(595.28, 841.89, 250, 250);

  test("a page the size of the first one fills the thumbnail", () => {
    const rect = overlayPagePlacement(595.28, 841.89, a4);
    expect(rect.x).toBe(0);
    expect(rect.y).toBeCloseTo(0);
    expect(rect.width).toBeCloseTo(a4.thumbnailWidth);
    expect(rect.height).toBeCloseTo(a4.thumbnailHeight);
  });

  test("a smaller page is anchored to the bottom-left PDF origin", () => {
    const rect = overlayPagePlacement(297.64, 420.945, a4);
    expect(rect.x).toBe(0);
    expect(rect.width).toBeCloseTo(a4.thumbnailWidth / 2);
    expect(rect.y + rect.height).toBeCloseTo(a4.thumbnailHeight);
  });

  test("a larger page overflows the top edge", () => {
    const rect = overlayPagePlacement(595.28, 1683.78, a4);
    expect(rect.y).toBeCloseTo(-a4.thumbnailHeight);
  });
});
