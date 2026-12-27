import { useEffect, useRef } from "react";

/**
 * Wheel delta that changes the zoom by one column. A trackpad pinch that
 * doubles the distance between the fingers comes to about 70, so a column
 * takes a deliberate pinch and a full one moves two or three. Also the most
 * one event counts for, as a mouse wheel notch is 100 or more.
 */
const DELTA_PER_STEP = 30;
/** Scale of a single page per unit of wheel delta. */
const SCALE_PER_DELTA = 0.012;
/**
 * The least time between steps, so a fast pinch or a wheel spun freely cannot
 * run through the columns, nor past the whole page a step arrives at.
 */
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

export interface PinchHandlers {
  /** Scales by `factor`; false where the zoom only goes in steps. */
  onScale: (factor: number, at: ZoomPoint) => boolean;
  onStep: (direction: ZoomDirection, at: ZoomPoint) => void;
}

const clampDelta = (delta: number): number =>
  Math.max(-DELTA_PER_STEP, Math.min(DELTA_PER_STEP, delta));

/**
 * Turns the wheel deltas of a pinch into zooming: scaling where `onScale`
 * takes it, and single steps elsewhere. The travel held is never more than one
 * step's worth, so none are owed once the gesture stops.
 */
export function createPinchZoom({ onScale, onStep }: PinchHandlers) {
  let travel = 0;
  let lastEvent = -Infinity;
  let lastStep = -Infinity;
  return (delta: number, time: number, at: ZoomPoint): void => {
    const turnedBack = travel * delta < 0;
    if (turnedBack || time - lastEvent > GESTURE_GAP_MS) travel = 0;
    lastEvent = time;
    const settling = time - lastStep < MIN_STEP_INTERVAL_MS;
    if (
      !settling &&
      onScale(Math.exp(-clampDelta(delta) * SCALE_PER_DELTA), at)
    ) {
      travel = 0;
      return;
    }
    travel = clampDelta(travel + delta);
    if (settling || Math.abs(travel) < DELTA_PER_STEP) return;
    lastStep = time;
    const direction = travel < 0 ? "in" : "out";
    travel = 0;
    onStep(direction, at);
  };
}

/**
 * Ctrl/Cmd + wheel zoom, which is also how a trackpad pinch arrives. The
 * handlers get the pointer's position.
 */
export function usePinchZoom(
  element: HTMLElement | null,
  handlers: PinchHandlers,
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!element) return;
    const pinch = createPinchZoom({
      onScale: (factor, at) => handlersRef.current.onScale(factor, at),
      onStep: (direction, at) => handlersRef.current.onStep(direction, at),
    });

    const handleWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const pixels =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * LINE_HEIGHT_PX
          : event.deltaY;
      const { clientX, clientY } = event;
      pinch(pixels, event.timeStamp, { clientX, clientY });
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [element]);
}
