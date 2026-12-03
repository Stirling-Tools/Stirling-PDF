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
});
