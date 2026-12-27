import { describe, expect, it } from "vitest";
import { createZoomStepper } from "@editor/components/pageTracks/hooks/usePinchZoom";

/** The steps a run of equal wheel events takes, one event every `every` ms. */
function steps(count: number, delta: number, every = 16) {
  const step = createZoomStepper();
  return Array.from({ length: count }, (_, i) => step(delta, i * every)).filter(
    (direction) => direction !== null,
  );
}

describe("createZoomStepper", () => {
  it("ignores a small pinch", () => {
    expect(steps(6, -5)).toEqual([]);
  });

  it("steps one column for a deliberate pinch", () => {
    expect(steps(10, -5)).toEqual(["in"]);
    expect(steps(10, 5)).toEqual(["out"]);
  });

  it("steps once for a mouse wheel notch, however large", () => {
    expect(steps(1, 120)).toEqual(["out"]);
    expect(steps(1, -900)).toEqual(["in"]);
  });

  it("holds a wheel spun freely to a few columns a second", () => {
    expect(steps(63, -120).length).toBeLessThanOrEqual(7);
  });

  it("owes no steps once the gesture stops", () => {
    const step = createZoomStepper();
    for (let i = 0; i < 10; i++) step(-120, i * 10);
    expect(step(-1, 700)).toBeNull();
  });

  it("does not add up small pinches with pauses between them", () => {
    expect(steps(10, -20, 600)).toEqual([]);
  });

  it("starts over when the pinch turns back", () => {
    const step = createZoomStepper();
    expect(step(-35, 0)).toBeNull();
    expect(step(10, 16)).toBeNull();
    expect(step(-10, 32)).toBeNull();
    expect(step(-30, 48)).toBe("in");
  });
});
