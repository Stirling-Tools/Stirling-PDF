import { describe, expect, it, vi } from "vitest";
import { createPinchZoom } from "@editor/components/pageTracks/hooks/usePinchZoom";

const at = { clientX: 0, clientY: 0 };

/** A pinch over a view that takes scaling only when `scales`. */
function pinchOver(scales: () => boolean = () => false) {
  const onScale = vi.fn((_factor: number) => scales());
  const onStep = vi.fn((_direction: "in" | "out") => {});
  const pinch = createPinchZoom({ onScale, onStep });
  return {
    onScale,
    onStep,
    send: (delta: number, time: number) => pinch(delta, time, at),
    steps: () => onStep.mock.calls.map(([direction]) => direction),
  };
}

/** The steps a run of equal wheel events takes, one event every `every` ms. */
function steps(count: number, delta: number, every = 16) {
  const pinch = pinchOver();
  for (let i = 0; i < count; i++) pinch.send(delta, i * every);
  return pinch.steps();
}

describe("createPinchZoom by columns", () => {
  it("ignores a small pinch", () => {
    expect(steps(5, -5)).toEqual([]);
  });

  it("steps one column for a deliberate pinch", () => {
    expect(steps(8, -5)).toEqual(["in"]);
    expect(steps(8, 5)).toEqual(["out"]);
  });

  it("steps once for a mouse wheel notch, however large", () => {
    expect(steps(1, 120)).toEqual(["out"]);
    expect(steps(1, -900)).toEqual(["in"]);
  });

  it("holds a wheel spun freely to a few columns a second", () => {
    expect(steps(63, -120).length).toBeLessThanOrEqual(7);
  });

  it("owes no steps once the gesture stops", () => {
    const pinch = pinchOver();
    for (let i = 0; i < 10; i++) pinch.send(-120, i * 10);
    pinch.send(-1, 700);
    expect(pinch.steps()).toEqual(["in"]);
  });

  it("does not add up small pinches with pauses between them", () => {
    expect(steps(10, -20, 600)).toEqual([]);
  });

  it("starts over when the pinch turns back", () => {
    const pinch = pinchOver();
    pinch.send(-25, 0);
    pinch.send(10, 16);
    pinch.send(-10, 32);
    expect(pinch.steps()).toEqual([]);
    pinch.send(-20, 48);
    expect(pinch.steps()).toEqual(["in"]);
  });
});

describe("createPinchZoom on a single page", () => {
  it("scales with every event and takes no steps", () => {
    const pinch = pinchOver(() => true);
    for (let i = 0; i < 20; i++) pinch.send(5, i * 16);
    expect(pinch.onScale).toHaveBeenCalledTimes(20);
    expect(pinch.onScale.mock.calls[0][0]).toBeLessThan(1);
    expect(pinch.steps()).toEqual([]);
  });

  it("needs a full step's travel to leave once it can scale no further", () => {
    let room = true;
    const pinch = pinchOver(() => room);
    for (let i = 0; i < 10; i++) pinch.send(10, i * 16);
    room = false;
    pinch.send(10, 160);
    pinch.send(10, 176);
    expect(pinch.steps()).toEqual([]);
    pinch.send(10, 192);
    expect(pinch.steps()).toEqual(["out"]);
  });

  it("pauses where a step arrives before scaling on from there", () => {
    let single = false;
    const pinch = pinchOver(() => single);
    pinch.send(-30, 0);
    single = true;
    pinch.onScale.mockClear();
    pinch.send(-10, 50);
    expect(pinch.onScale).not.toHaveBeenCalled();
    pinch.send(-10, 200);
    expect(pinch.onScale).toHaveBeenCalledOnce();
    expect(pinch.steps()).toEqual(["in"]);
  });
});
