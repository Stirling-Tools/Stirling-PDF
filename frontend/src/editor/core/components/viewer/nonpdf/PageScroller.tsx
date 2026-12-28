import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useWheelZoom } from "@editor/hooks/useWheelZoom";
import { formatFileSize } from "@editor/utils/fileUtils";
import type { ImageStageProps } from "@editor/components/viewer/nonpdf/ImageStage";
import {
  PageImage,
  turnedSize,
  type Size,
} from "@editor/components/viewer/nonpdf/PageImage";
import {
  currentPage,
  layOutPages,
  PAGE_GAP,
  pageAt,
  type PageLayout,
} from "@editor/components/viewer/nonpdf/pageLayout";
import {
  useDragPan,
  useStageViewport,
} from "@editor/components/viewer/nonpdf/useStageViewport";
import {
  clampScale,
  usePageBarBridge,
  ZOOM_STEP,
} from "@editor/components/viewer/nonpdf/usePageBarBridge";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";
import { PdfViewerToolbarDock } from "@editor/components/viewer/PdfViewerToolbarDock";

/** Stands in until any page has loaded and shown its real size. */
const ASSUMED_PAGE: Size = { width: 800, height: 1100 };
const LOAD_DELAY_MS = 80;

/** Pages in one scrolling column. Only those near the window are decoded. */
export function PageScroller({ pages, name, fileSize }: ImageStageProps) {
  const { t } = useTranslation();
  const stageRef = useRef<HTMLDivElement>(null);
  const [naturals, setNaturals] = useState<ReadonlyMap<number, Size>>(
    () => new Map(),
  );
  /** Multiplies each page's fit-to-width scale, so pages of any resolution zoom together. */
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const viewport = useStageViewport(stageRef);
  const { panning, startPan } = useDragPan();
  /** What sits at the top of the window: a page, and how far down it. */
  const anchor = useRef({ index: 0, fraction: 0 });
  const placedLayout = useRef<PageLayout | null>(null);

  const { scales, layout } = useMemo(() => {
    const [typical = ASSUMED_PAGE] = naturals.values();
    const room = Math.max(1, viewport.width - 2 * PAGE_GAP);
    const turned = Array.from({ length: pages.count }, (_, index) =>
      turnedSize(naturals.get(index) ?? typical, rotation),
    );
    const pageScales = turned.map(
      ({ width }) => Math.min(1, room / width) * zoom,
    );
    return {
      scales: pageScales,
      layout: layOutPages(
        turned.map(({ width, height }, index) => ({
          width: Math.floor(width * pageScales[index]),
          height: Math.floor(height * pageScales[index]),
        })),
      ),
    };
  }, [naturals, pages.count, rotation, viewport.width, zoom]);

  // Zooming, turning, or learning a page's real size moves everything below it.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const { index, fraction } = anchor.current;
    const placed = placedLayout.current;
    placedLayout.current = layout;
    if (index === 0 && fraction === 0) return;
    // Setting scrollTop cancels a smooth scroll in progress, so leave it alone
    // when the anchor page has not moved.
    if (
      placed?.tops[index] === layout.tops[index] &&
      placed.sizes[index].height === layout.sizes[index].height
    )
      return;
    stage.scrollTop =
      layout.tops[index] + fraction * layout.sizes[index].height;
  }, [layout]);

  const onScroll = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const top = stage.scrollTop;
    const index = pageAt(layout, top);
    anchor.current = {
      index,
      fraction: Math.max(
        0,
        (top - layout.tops[index]) / Math.max(1, layout.sizes[index].height),
      ),
    };
    setScrollTop(top);
    setPageIndex(currentPage(layout, top, stage.clientHeight));
  };

  const goTo = (target: number) => {
    const index = Math.min(pages.count - 1, Math.max(0, target));
    // Set here as well as on scroll: pages that all fit on screen never scroll.
    setPageIndex(index);
    anchor.current = { index, fraction: 0 };
    stageRef.current?.scrollTo(0, index === 0 ? 0 : layout.tops[index]);
  };

  const onSize = useCallback((index: number, size: Size) => {
    setNaturals((known) => {
      const prior = known.get(index);
      return prior?.width === size.width && prior.height === size.height
        ? known
        : new Map(known).set(index, size);
    });
  }, []);

  const scale = scales[pageIndex];
  const fitScale = scale / zoom;
  const zoomBy = useCallback(
    (factor: number) =>
      setZoom((current) => clampScale(fitScale * current * factor) / fitScale),
    [fitScale],
  );
  const zoomIn = useCallback(() => zoomBy(ZOOM_STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy]);
  useWheelZoom({ ref: stageRef, onZoomIn: zoomIn, onZoomOut: zoomOut });
  const toggleFit = () => setZoom(zoom === 1 ? 1 / fitScale : 1);
  const barReady = usePageBarBridge({
    pageIndex,
    pageCount: pages.count,
    scale,
    rotation,
    goTo,
    zoomBy,
    zoomTo: (target) => setZoom(target / fitScale),
    fitWidth: () => setZoom(1),
    fitPage: () => {
      const fittedHeight = layout.sizes[pageIndex].height / zoom;
      const room = viewport.height - 2 * PAGE_GAP;
      setZoom(Math.min(1, clampScale(room / fittedHeight)));
    },
    rotateTo: setRotation,
  });

  const wide = layout.width > viewport.width;
  const pannable = wide || layout.height > viewport.height;
  const first = pageAt(layout, scrollTop - viewport.height);
  const last = pageAt(layout, scrollTop + 2 * viewport.height);
  const nearby = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const natural = naturals.get(pageIndex);
  const info = [
    natural && `${natural.width} × ${natural.height}`,
    formatFileSize(fileSize),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="nonpdf-view">
      <ViewerToolbar info={info} />
      <div
        ref={stageRef}
        className="nonpdf-stage"
        data-testid="page-scroller"
        data-pannable={pannable || undefined}
        data-panning={panning || undefined}
        tabIndex={0}
        role="region"
        aria-label={name}
        onScroll={onScroll}
        onPointerDown={pannable ? startPan : undefined}
        onDoubleClick={toggleFit}
        onKeyDown={(event) => {
          if (wide) return;
          if (event.key === "ArrowRight") goTo(pageIndex + 1);
          else if (event.key === "ArrowLeft") goTo(pageIndex - 1);
        }}
      >
        <div
          className="nonpdf-pages"
          style={{ width: layout.width, height: layout.height }}
        >
          {nearby.map((index) => (
            <div
              key={index}
              className="nonpdf-pages__page"
              style={{
                top: layout.tops[index],
                width: layout.sizes[index].width,
                height: layout.sizes[index].height,
              }}
            >
              <PageImage
                pages={pages}
                index={index}
                alt={`${name}, ${t("viewer.nonPdf.pageOf", "{{page}} of {{total}}", { page: index + 1, total: pages.count })}`}
                natural={naturals.get(index) ?? null}
                onSize={onSize}
                scale={scales[index]}
                rotation={rotation}
                loadDelayMs={LOAD_DELAY_MS}
              />
            </div>
          ))}
        </div>
      </div>
      {barReady && <PdfViewerToolbarDock />}
    </div>
  );
}
