import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";

const OPEN_DELAY_MS = 200;
// Shorter once a flyout is open, but long enough to cross a neighbour on the way to it.
const SWITCH_DELAY_MS = 90;
const CLOSE_DELAY_MS = 260;

export interface StyleFlyout {
  openTool: AnnotationToolId | null;
  /** True when the keyboard opened it, so focus belongs inside and leaving with the mouse keeps it open. */
  fromKeyboard: boolean;
  open: (tool: AnnotationToolId, fromKeyboard?: boolean) => void;
  close: () => void;
  buttonHover: (tool: AnnotationToolId) => {
    onPointerEnter: (event: ReactPointerEvent) => void;
    onPointerLeave: (event: ReactPointerEvent) => void;
  };
  flyoutHover: {
    onPointerEnter: () => void;
    onPointerLeave: (event: ReactPointerEvent) => void;
  };
}

/**
 * Which tool's style flyout is open. Hovering with a mouse opens it after a
 * short delay; touch has no hover, so callers open it on a tap instead.
 */
export function useStyleFlyout(): StyleFlyout {
  const [openTool, setOpenTool] = useState<AnnotationToolId | null>(null);
  const [fromKeyboard, setFromKeyboard] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const stopWaitingForRelease = useRef<(() => void) | undefined>(undefined);

  const cancelPending = useCallback(() => {
    window.clearTimeout(timer.current);
    stopWaitingForRelease.current?.();
    stopWaitingForRelease.current = undefined;
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const open = useCallback(
    (tool: AnnotationToolId, keyboard = false) => {
      cancelPending();
      setOpenTool(tool);
      setFromKeyboard(keyboard);
    },
    [cancelPending],
  );

  const close = useCallback(() => {
    cancelPending();
    setOpenTool(null);
    setFromKeyboard(false);
  }, [cancelPending]);

  const leave = (event: ReactPointerEvent) => {
    cancelPending();
    if (event.pointerType !== "mouse" || fromKeyboard || !openTool) return;
    const closeSoon = () => {
      timer.current = window.setTimeout(close, CLOSE_DELAY_MS);
    };
    if (event.buttons === 0) {
      closeSoon();
      return;
    }
    // A slider or colour drag can run past the edge: wait for it to end.
    window.addEventListener("pointerup", closeSoon, { once: true });
    stopWaitingForRelease.current = () =>
      window.removeEventListener("pointerup", closeSoon);
  };

  return {
    openTool,
    fromKeyboard,
    open,
    close,
    buttonHover: (tool) => ({
      onPointerEnter: (event) => {
        if (event.pointerType !== "mouse" || event.buttons !== 0) return;
        if (fromKeyboard) return;
        cancelPending();
        if (openTool === tool) return;
        timer.current = window.setTimeout(
          () => open(tool),
          openTool ? SWITCH_DELAY_MS : OPEN_DELAY_MS,
        );
      },
      onPointerLeave: leave,
    }),
    flyoutHover: { onPointerEnter: cancelPending, onPointerLeave: leave },
  };
}
