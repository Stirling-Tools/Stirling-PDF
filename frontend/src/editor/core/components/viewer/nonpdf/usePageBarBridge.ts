import { useLayoutEffect, useRef, useState } from "react";
import { ZoomMode } from "@embedpdf/plugin-zoom/react";
import { useViewer } from "@editor/contexts/ViewerContext";

/** The step the page bar's zoom buttons show before the new scale arrives. */
export const ZOOM_STEP = 1.2;
const MIN_SCALE = 0.05;
const MAX_SCALE = 16;

export const clampScale = (scale: number) =>
  Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

export interface PageBarView {
  pageIndex: number;
  pageCount: number;
  scale: number;
  /** Clockwise, in degrees. */
  rotation: number;
  goTo: (index: number) => void;
  zoomBy: (factor: number) => void;
  zoomTo: (scale: number) => void;
  fitWidth: () => void;
  fitPage: () => void;
  rotateTo: (degrees: number) => void;
}

/**
 * Drives the PDF viewer's page and zoom bar from an image, by standing in for
 * the PDF engine behind the viewer's bridges. Returns whether the bridges are
 * registered; the bar reads them as it mounts, so draw it only once they are.
 */
export function usePageBarBridge(view: PageBarView): boolean {
  const {
    registerBridge,
    triggerImmediateScrollUpdate,
    triggerImmediateZoomUpdate,
    triggerImmediateRotationUpdate,
  } = useViewer();
  const [ready, setReady] = useState(false);
  const { pageIndex, pageCount, scale, rotation } = view;

  const latest = useRef(view);
  useLayoutEffect(() => {
    latest.current = view;
  });

  useLayoutEffect(() => {
    const goTo = (index: number) => latest.current.goTo(index);
    registerBridge("scroll", {
      state: { currentPage: pageIndex + 1, totalPages: pageCount },
      api: {
        scrollToPage: ({ pageNumber }) => goTo(pageNumber - 1),
        scrollToPreviousPage: () => goTo(latest.current.pageIndex - 1),
        scrollToNextPage: () => goTo(latest.current.pageIndex + 1),
      },
    });
    triggerImmediateScrollUpdate(pageIndex + 1, pageCount);
  }, [pageIndex, pageCount, registerBridge, triggerImmediateScrollUpdate]);

  useLayoutEffect(() => {
    // The bar guesses the new zoom itself, within a PDF's limits; at this
    // view's own limit no new scale would follow to correct the guess.
    const step = (factor: number) => {
      const next = clampScale(latest.current.scale * factor);
      latest.current.zoomBy(factor);
      triggerImmediateZoomUpdate(Math.round(next * 100));
    };
    registerBridge("zoom", {
      state: { currentZoom: scale, zoomPercent: Math.round(scale * 100) },
      api: {
        zoomIn: () => step(ZOOM_STEP),
        zoomOut: () => step(1 / ZOOM_STEP),
        toggleMarqueeZoom: () => undefined,
        requestZoom: (level) => {
          if (typeof level === "number") latest.current.zoomTo(level);
          else if (level === ZoomMode.FitPage) latest.current.fitPage();
          else latest.current.fitWidth();
        },
      },
    });
    triggerImmediateZoomUpdate(Math.round(scale * 100));
  }, [scale, registerBridge, triggerImmediateZoomUpdate]);

  useLayoutEffect(() => {
    const quarterTurns = rotation / 90;
    const turnTo = (turns: number) =>
      latest.current.rotateTo((((turns % 4) + 4) % 4) * 90);
    registerBridge("rotation", {
      state: { rotation: quarterTurns },
      api: {
        rotateForward: () => turnTo(quarterTurns + 1),
        rotateBackward: () => turnTo(quarterTurns - 1),
        setRotation: turnTo,
        getRotation: () => quarterTurns,
      },
    });
    triggerImmediateRotationUpdate(quarterTurns);
  }, [rotation, registerBridge, triggerImmediateRotationUpdate]);

  useLayoutEffect(() => {
    setReady(true);
    return () => {
      registerBridge("scroll", null);
      registerBridge("zoom", null);
      registerBridge("rotation", null);
    };
  }, [registerBridge]);

  return ready;
}
