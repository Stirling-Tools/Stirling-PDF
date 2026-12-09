import { describe, expect, it } from "vitest";
import { turnRect } from "@editor/components/viewer/uprightImageStampHandler";

const page = { width: 600, height: 800 };

describe("turnRect", () => {
  it("swaps width and height about the centre", () => {
    const rect = {
      origin: { x: 100, y: 200 },
      size: { width: 180, height: 40 },
    };
    expect(turnRect(rect, page)).toEqual({
      origin: { x: 170, y: 130 },
      size: { width: 40, height: 180 },
    });
  });

  it("keeps the turned rect on the page", () => {
    const rect = { origin: { x: 0, y: 0 }, size: { width: 180, height: 40 } };
    expect(turnRect(rect, page).origin).toEqual({ x: 70, y: 0 });
  });

  it("shrinks a turned rect that no longer fits without stretching it", () => {
    const rect = { origin: { x: 0, y: 0 }, size: { width: 800, height: 400 } };
    expect(turnRect(rect, page).size).toEqual({ width: 400, height: 800 });
    const tall = { origin: { x: 0, y: 0 }, size: { width: 300, height: 900 } };
    expect(turnRect(tall, page).size).toEqual({ width: 600, height: 200 });
  });

  it("turns about a given centre, not the rect's own", () => {
    // EmbedPDF clamped this wide rect in from x=-60; the click was at x=30.
    const rect = { origin: { x: 0, y: 300 }, size: { width: 180, height: 40 } };
    expect(turnRect(rect, page, { x: 30, y: 320 }).origin).toEqual({
      x: 10,
      y: 230,
    });
  });
});
