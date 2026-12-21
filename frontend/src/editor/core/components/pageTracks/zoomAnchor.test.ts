// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureZoomAnchor,
  isGestureLive,
  zoomGestureAnchor,
  type ZoomGesture,
} from "@editor/components/pageTracks/zoomAnchor";

function rect(left: number, top: number, width: number, height: number) {
  return DOMRect.fromRect({ x: left, y: top, width, height });
}

/** A scroller holding one tile: a 100 x 140 page above a 20px footer. */
function tileAt(pageTop: number) {
  const scroller = document.createElement("div");
  const tile = document.createElement("div");
  tile.dataset.pageId = "p1";
  const area = document.createElement("div");
  area.setAttribute("data-page-area", "");
  tile.append(area);
  scroller.append(tile);
  document.body.append(scroller);
  tile.getBoundingClientRect = () => rect(0, pageTop, 100, 160);
  area.getBoundingClientRect = () => rect(0, pageTop, 100, 140);
  document.elementFromPoint = () => area;
  return { scroller, tile, area };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("captureZoomAnchor", () => {
  it("measures the spot on the page, leaving the footer out", () => {
    const { scroller } = tileAt(0);
    const anchor = captureZoomAnchor(scroller, { clientX: 50, clientY: 70 });
    expect(anchor).toMatchObject({ pageId: "p1", fx: 0.5, fy: 0.5 });
  });
});

describe("zoomGestureAnchor", () => {
  const at = { clientX: 50, clientY: 70 };
  const held = {
    pageId: "p1",
    fx: 0.5,
    fy: 0.25,
    at,
  };

  it("keeps the gesture's anchor while the pinch carries on", () => {
    const { scroller } = tileAt(0);
    const gesture: ZoomGesture = {
      anchor: held,
      time: 0,
      placed: { left: 0, top: 0 },
    };
    expect(zoomGestureAnchor(gesture, scroller, at, 100)).toBe(held);
  });

  it("starts afresh after an ordinary scroll moved the page", () => {
    const { scroller } = tileAt(-300);
    const gesture: ZoomGesture = {
      anchor: held,
      time: 0,
      placed: { left: 0, top: 0 },
    };
    const anchor = zoomGestureAnchor(gesture, scroller, at, 100);
    expect(anchor).not.toBe(held);
    expect(anchor?.fy).toBeCloseTo(370 / 140);
  });
});

describe("isGestureLive", () => {
  const gesture: ZoomGesture = {
    anchor: { pageId: "p1", fx: 0.5, fy: 0.5, at: { clientX: 0, clientY: 0 } },
    time: 1000,
    placed: null,
  };

  it("holds while zoom steps keep coming", () => {
    expect(isGestureLive(gesture, 1100)).toBe(true);
  });

  it("ends once the pinch has paused", () => {
    expect(isGestureLive(gesture, 2000)).toBe(false);
  });
});
