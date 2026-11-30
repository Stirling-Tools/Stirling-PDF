import { useEffect, useState } from "react";

import { truncateCenter } from "@editor/utils/textUtils";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import "@editor/components/viewer/readerRail/ReaderDocumentTitle.css";

/** Scrolled less than this counts as being at the top of the document. */
const AT_TOP_PX = 8;
/** A pointer this close to the top of the window brings the name back. */
const REVEAL_ZONE_PX = 72;

interface ReaderDocumentTitleProps {
  name: string;
  /** Space the side panels take on the right, in rem. */
  rightMarginRem: number;
  scrollbarWidth: number;
}

/**
 * The name of the document being read, floated over the top of the pages as
 * the page bar is over the bottom. Reading hides the workbench bar that names
 * it everywhere else, and with several documents open nothing else would.
 *
 * Shown at the top of the document and while the pointer is near the top of
 * the window; scrolled into the pages, it fades so it never sits over the text.
 */
export function ReaderDocumentTitle({
  name,
  rightMarginRem,
  scrollbarWidth,
}: ReaderDocumentTitleProps) {
  const [atTop, setAtTop] = useState(true);
  const [pointerNear, setPointerNear] = useState(false);

  // A newly opened document starts at its top; a restored position corrects
  // this with the scroll it makes.
  useEffect(() => setAtTop(true), [name]);

  useEffect(() => {
    // Captured, because scroll does not bubble and the scroller belongs to the
    // viewer. Only a scroller holding pages counts, so side panels are ignored.
    const onScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.querySelector("[data-page-index]")) return;
      setAtTop(target.scrollTop <= AT_TOP_PX);
    };
    const onPointerMove = (event: PointerEvent) =>
      setPointerNear(event.clientY <= REVEAL_ZONE_PX);
    const onPointerLeave = () => setPointerNear(false);

    window.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener(
        "pointerleave",
        onPointerLeave,
      );
    };
  }, []);

  const visible = atTop || pointerNear;

  return (
    <div
      className="reader-document-title-dock"
      data-visible={visible || undefined}
      // Centred on the pages the same way the page bar's dock is.
      style={{
        right: `${rightMarginRem}rem`,
        paddingInlineEnd: `${scrollbarWidth}px`,
      }}
    >
      <div
        className={`reader-document-title ${privateContentClassName}`}
        title={name}
      >
        {truncateCenter(name, 60)}
      </div>
    </div>
  );
}

export default ReaderDocumentTitle;
