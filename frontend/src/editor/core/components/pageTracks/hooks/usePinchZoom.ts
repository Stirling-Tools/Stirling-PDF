import { RefObject, useEffect, useRef } from "react";

/** Zoom per pixel of wheel delta: a typical trackpad pinch is a few hundred. */
const ZOOM_PER_PIXEL = 0.012;
/** A mouse wheel notch is ~100px in one event; capped so it is one modest step. */
const MAX_EVENT_DELTA = 25;
/** Firefox reports line deltas; a line is about this many pixels. */
const LINE_HEIGHT_PX = 16;

export interface ZoomPoint {
  clientX: number;
  clientY: number;
}

/**
 * Ctrl/Cmd + wheel zoom, which is also how a trackpad pinch arrives, scaled
 * by a factor that follows the size of the gesture rather than a fixed step
 * per event. Events are summed and applied once per animation frame, so a
 * fast pinch renders once a frame. `onZoom` gets the factor and the pointer.
 */
export function usePinchZoom(
  ref: RefObject<HTMLElement | null>,
  onZoom: (factor: number, at: ZoomPoint) => void,
) {
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let delta = 0;
    let point: ZoomPoint = { clientX: 0, clientY: 0 };
    let frame: number | null = null;

    const apply = () => {
      frame = null;
      const factor = Math.exp(-delta * ZOOM_PER_PIXEL);
      delta = 0;
      if (factor !== 1) onZoomRef.current(factor, point);
    };

    const handleWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const pixels =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * LINE_HEIGHT_PX
          : event.deltaY;
      delta += Math.max(-MAX_EVENT_DELTA, Math.min(MAX_EVENT_DELTA, pixels));
      point = { clientX: event.clientX, clientY: event.clientY };
      frame ??= requestAnimationFrame(apply);
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", handleWheel);
      if (frame != null) cancelAnimationFrame(frame);
    };
  }, [ref]);
}
