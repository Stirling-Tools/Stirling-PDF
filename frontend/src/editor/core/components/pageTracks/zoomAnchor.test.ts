// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureZoomAnchor,
  restoreZoomAnchor,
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

  it("takes the nearest page when the pointer is beside it", () => {
    const { scroller } = tileAt(0);
    document.elementFromPoint = () => scroller;
    const anchor = captureZoomAnchor(scroller, { clientX: 150, clientY: 70 });
    expect(anchor).toMatchObject({ pageId: "p1", fy: 0.5 });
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
      placed: { left: 0, top: 0 },
    };
    expect(zoomGestureAnchor(gesture, scroller, at)).toBe(held);
  });

  it("starts afresh after an ordinary scroll moved the page", () => {
    const { scroller } = tileAt(-300);
    const gesture: ZoomGesture = {
      anchor: held,
      placed: { left: 0, top: 0 },
    };
    const anchor = zoomGestureAnchor(gesture, scroller, at);
    expect(anchor).not.toBe(held);
    expect(anchor?.fy).toBeCloseTo(370 / 140);
  });
});

describe("restoreZoomAnchor", () => {
  /** A 400px high view scrolled so far down, with the page moving as it scrolls. */
  function scrolledView() {
    const { scroller, area } = tileAt(0);
    scroller.scrollTop = 1000;
    scroller.getBoundingClientRect = () => rect(0, 0, 300, 400);
    Object.defineProperty(scroller, "clientHeight", { value: 400 });
    area.getBoundingClientRect = () =>
      rect(0, 1300 - scroller.scrollTop, 100, 140);
    return { scroller, area };
  }
  const anchor = {
    pageId: "p1",
    fx: 0.5,
    fy: 0.5,
    at: { clientX: 50, clientY: 100 },
  };

  it("puts the spot back under the pointer", () => {
    const { scroller, area } = scrolledView();
    const gesture = restoreZoomAnchor(scroller, anchor);
    expect(area.getBoundingClientRect().top).toBe(30);
    expect(gesture.anchor).toBe(anchor);
  });

  it("centres the page, and carries on from the spot that puts there", () => {
    const { scroller, area } = scrolledView();
    const gesture = restoreZoomAnchor(scroller, anchor, 1);
    expect(area.getBoundingClientRect().top).toBe(130);
    expect(gesture.anchor.fy).toBeCloseTo((100 - 130) / 140);
  });
});
