import { useEffect, useRef, type RefObject } from "react";
import { useRotateCapability } from "@embedpdf/plugin-rotate/react";

/** Where a press landed on a page, as fractions of the unrotated page (y down). */
export interface PageClick {
  pageIndex: number;
  x: number;
  y: number;
}

/**
 * Maps a point on a page as shown, as fractions of its box, back to the
 * unrotated page. `turns` is the clockwise quarter turns it is shown at.
 */
export function unturnPagePoint(
  u: number,
  v: number,
  turns: number,
): { x: number; y: number } {
  switch (((turns % 4) + 4) % 4) {
    case 1:
      return { x: v, y: 1 - u };
    case 2:
      return { x: 1 - u, y: 1 - v };
    case 3:
      return { x: 1 - v, y: u };
    default:
      return { x: u, y: v };
  }
}

/** The last press anywhere in the document, or null when it was not on a page. */
export function useLastPageClick(): RefObject<PageClick | null> {
  const { provides: rotate } = useRotateCapability();
  const lastClickRef = useRef<PageClick | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const pageEl =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-page-index]")
          : null;
      const box = pageEl?.getBoundingClientRect();
      if (!pageEl || !box || box.width === 0 || box.height === 0) {
        lastClickRef.current = null;
        return;
      }
      const viewTurns = rotate?.getRotation() ?? 0;
      const pageTurns = Number(pageEl.dataset.pageRotation ?? 0);
      lastClickRef.current = {
        pageIndex: Number(pageEl.dataset.pageIndex),
        ...unturnPagePoint(
          (e.clientX - box.left) / box.width,
          (e.clientY - box.top) / box.height,
          viewTurns + pageTurns,
        ),
      };
    };
    // Capture, so a handler that stops the event can't hide the press.
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [rotate]);

  return lastClickRef;
}
