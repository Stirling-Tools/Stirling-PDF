import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";

const OPEN_DELAY_MS = 200;
const CLOSE_DELAY_MS = 260;

export interface StyleFlyout {
  openTool: AnnotationToolId | null;
  /** True when the keyboard opened it, so focus belongs inside and leaving with the mouse keeps it open. */
  fromKeyboard: boolean;
  open: (tool: AnnotationToolId, fromKeyboard?: boolean) => void;
  /** Whether a mouse is over the tool's button. Always false for touch. */
  isHovering: (tool: AnnotationToolId) => boolean;
  close: () => void;
  /** Closes it, first moving focus from inside it to its tool's button. */
  closeAndReturnFocus: () => void;
  flyoutRef: RefObject<HTMLDivElement | null>;
  buttonRef: (
    tool: AnnotationToolId,
  ) => (element: HTMLButtonElement | null) => void;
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
 * Which tool's style flyout is open. Only the tool in use can show one, so
 * crossing other tools on the way somewhere never covers the panel. Hovering it
 * with a mouse opens it after a short delay; touch has no hover, so callers open
 * it on a tap instead.
 */
export function useStyleFlyout(activeTool: AnnotationToolId): StyleFlyout {
  const [requestedTool, setRequestedTool] = useState<AnnotationToolId | null>(
    null,
  );
  const [fromKeyboard, setFromKeyboard] = useState(false);
  const openTool = requestedTool === activeTool ? requestedTool : null;
  const hoveredTool = useRef<AnnotationToolId | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const stopWaitingForRelease = useRef<(() => void) | undefined>(undefined);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<AnnotationToolId, HTMLButtonElement>());

  const cancelPending = useCallback(() => {
    window.clearTimeout(timer.current);
    stopWaitingForRelease.current?.();
    stopWaitingForRelease.current = undefined;
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const open = useCallback(
    (tool: AnnotationToolId, keyboard = false) => {
      cancelPending();
      setRequestedTool(tool);
      setFromKeyboard(keyboard);
    },
    [cancelPending],
  );

  const close = useCallback(() => {
    cancelPending();
    setRequestedTool(null);
    setFromKeyboard(false);
  }, [cancelPending]);

  const closeAndReturnFocus = useCallback(() => {
    if (openTool && flyoutRef.current?.contains(document.activeElement)) {
      buttons.current.get(openTool)?.focus();
    }
    close();
  }, [openTool, close]);

  const leave = (event: ReactPointerEvent) => {
    cancelPending();
    if (event.pointerType !== "mouse" || fromKeyboard || !requestedTool) {
      return;
    }
    const closeSoon = () => {
      timer.current = window.setTimeout(closeAndReturnFocus, CLOSE_DELAY_MS);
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
    isHovering: (tool) => hoveredTool.current === tool,
    close,
    closeAndReturnFocus,
    flyoutRef,
    buttonRef: (tool) => (element) => {
      if (element) buttons.current.set(tool, element);
      else buttons.current.delete(tool);
    },
    buttonHover: (tool) => ({
      onPointerEnter: (event) => {
        if (event.pointerType !== "mouse" || event.buttons !== 0) return;
        hoveredTool.current = tool;
        if (fromKeyboard || tool !== activeTool) return;
        cancelPending();
        if (openTool === tool) return;
        timer.current = window.setTimeout(() => open(tool), OPEN_DELAY_MS);
      },
      onPointerLeave: (event) => {
        hoveredTool.current = null;
        leave(event);
      },
    }),
    flyoutHover: { onPointerEnter: cancelPending, onPointerLeave: leave },
  };
}
