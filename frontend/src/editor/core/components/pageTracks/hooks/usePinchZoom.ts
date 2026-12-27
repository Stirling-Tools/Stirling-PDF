import { useEffect, useRef } from "react";

/**
 * Wheel delta that changes the zoom by one column. A trackpad pinch that
 * doubles the distance between the fingers comes to about 70, so a column
 * takes a deliberate pinch and a full one moves two or three.
 */
const DELTA_PER_STEP = 40;
/** The least time between steps, so a fast pinch or a wheel spun freely cannot run through the columns. */
const MIN_STEP_INTERVAL_MS = 150;
/** After a pause this long the travel so far is dropped, so small pinches never add up to a step. */
const GESTURE_GAP_MS = 500;
/** Firefox reports line deltas; a line is about this many pixels. */
const LINE_HEIGHT_PX = 16;

export type ZoomDirection = "in" | "out";

export interface ZoomPoint {
  clientX: number;
  clientY: number;
}

/**
 * Turns the wheel deltas of a pinch into single zoom steps. The travel held is
 * never more than one step's worth, so a large event, such as a mouse wheel
 * notch, is one step and none are owed once the gesture stops.
 */
export function createZoomStepper(): (
  delta: number,
  time: number,
) => ZoomDirection | null {
  let travel = 0;
  let lastEvent = -Infinity;
  let lastStep = -Infinity;
  return (delta, time) => {
    const turnedBack = travel * delta < 0;
    if (turnedBack || time - lastEvent > GESTURE_GAP_MS) travel = 0;
    lastEvent = time;
    travel = Math.max(
      -DELTA_PER_STEP,
      Math.min(DELTA_PER_STEP, travel + delta),
    );
    if (
      Math.abs(travel) < DELTA_PER_STEP ||
      time - lastStep < MIN_STEP_INTERVAL_MS
    ) {
      return null;
    }
    lastStep = time;
    const direction = travel < 0 ? "in" : "out";
    travel = 0;
    return direction;
  };
}

/**
 * Ctrl/Cmd + wheel zoom, which is also how a trackpad pinch arrives, in
 * steps: `onStep` gets each step's direction and the pointer.
 */
export function usePinchZoom(
  element: HTMLElement | null,
  onStep: (direction: ZoomDirection, at: ZoomPoint) => void,
) {
  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;

  useEffect(() => {
    if (!element) return;
    const step = createZoomStepper();

    const handleWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const pixels =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * LINE_HEIGHT_PX
          : event.deltaY;
      const direction = step(pixels, event.timeStamp);
      if (direction) {
        onStepRef.current(direction, {
          clientX: event.clientX,
          clientY: event.clientY,
        });
      }
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [element]);
}
