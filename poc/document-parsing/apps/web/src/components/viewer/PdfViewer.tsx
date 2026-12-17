import { useEffect, useRef, useState } from "react";
import type { LoadedPdf } from "../../hooks/usePdf";
import { useWidth } from "../../hooks/useSmallHooks";
import { scrollOffsetFor } from "../../lib/geometry";
import type { ViewOptions } from "../../lib/viewModel";
import type { Box, FocusTarget, StirlingDocument } from "../../types";
import { PdfPage } from "./PdfPage";
import { usePageData } from "./usePageData";

interface Props {
  loaded: LoadedPdf;
  doc: StirlingDocument | null;
  view: ViewOptions;
  selectedId: string | null;
  focus: FocusTarget | null;
  onSelect: (id: string) => void;
  onScrollEl?: (el: HTMLDivElement | null) => void;
}

const MAX_PAGE_WIDTH = 980;
const FLASH_MS = 1800;

export function PdfViewer({ loaded, doc, view, selectedId, focus, onSelect, onScrollEl }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const width = Math.min(useWidth(scrollRef) - 48, MAX_PAGE_WIDTH);
  const pages = usePageData(doc, view, loaded.sizes.length);
  const [flash, setFlash] = useState<{ page: number; box?: Box; nonce: number } | null>(null);

  useEffect(() => {
    onScrollEl?.(scrollRef.current);
    return () => onScrollEl?.(null);
  }, [onScrollEl]);

  useEffect(() => {
    const scroller = scrollRef.current;
    const el = scroller?.querySelector<HTMLElement>(`[data-page="${focus?.page}"]`);
    if (!focus || !scroller || !el) return;
    scroller.scrollTo({ top: scrollOffsetFor(el.offsetTop, el.offsetHeight, focus.box), behavior: "smooth" });
    setFlash({ page: focus.page, box: focus.box, nonce: focus.nonce });
    const t = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [focus]);

  return (
    <div className="viewer-scroll" ref={scrollRef}>
      <div className="viewer-pages">
        {width > 0 &&
          loaded.sizes.map((size, i) => (
            <PdfPage
              key={i}
              pdf={loaded.pdf}
              page={i + 1}
              width={width}
              aspect={size.height / size.width}
              route={pages[i].route}
              blocks={pages[i].blocks}
              orderBlocks={pages[i].orderBlocks}
              formFields={pages[i].formFields}
              hiddenText={pages[i].hiddenText}
              view={view}
              selectedId={selectedId}
              flash={flash?.page === i + 1 ? flash : null}
              onSelect={onSelect}
            />
          ))}
      </div>
    </div>
  );
}
