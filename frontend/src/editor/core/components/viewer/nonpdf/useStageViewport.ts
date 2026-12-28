import {
  useLayoutEffect,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import type { Size } from "@editor/components/viewer/nonpdf/PageImage";

/** The scroll area's size inside its scrollbars and padding, kept current. */
export function useStageViewport(ref: RefObject<HTMLDivElement | null>): Size {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const stage = ref.current;
    if (!stage) return;
    const measure = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(stage);
      setViewport({
        width: stage.clientWidth,
        height:
          stage.clientHeight -
          parseFloat(paddingTop) -
          parseFloat(paddingBottom),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [ref]);
  return viewport;
}

/** Drag to scroll with a mouse or pen. */
export function useDragPan() {
  const [panning, setPanning] = useState(false);
  const startPan = (event: PointerEvent<HTMLDivElement>) => {
    // Touch already scrolls the stage natively.
    if (event.button !== 0 || event.pointerType === "touch") return;
    const stage = event.currentTarget;
    const box = stage.getBoundingClientRect();
    const onScrollbar =
      event.clientX - box.left > stage.clientWidth ||
      event.clientY - box.top > stage.clientHeight;
    if (onScrollbar) return;
    const from = {
      x: event.clientX + stage.scrollLeft,
      y: event.clientY + stage.scrollTop,
    };
    stage.setPointerCapture(event.pointerId);
    setPanning(true);
    const move = (e: globalThis.PointerEvent) =>
      stage.scrollTo(from.x - e.clientX, from.y - e.clientY);
    const stop = () => {
      stage.removeEventListener("pointermove", move);
      setPanning(false);
    };
    stage.addEventListener("pointermove", move);
    stage.addEventListener("lostpointercapture", stop, { once: true });
  };
  return { panning, startPan };
}
