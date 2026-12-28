import { useCallback, useRef, useState } from "react";
import { useWheelZoom } from "@editor/hooks/useWheelZoom";
import { formatFileSize } from "@editor/utils/fileUtils";
import {
  PageImage,
  turnedSize,
  type Size,
} from "@editor/components/viewer/nonpdf/PageImage";
import { PageScroller } from "@editor/components/viewer/nonpdf/PageScroller";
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

export interface ImagePages {
  count: number;
  /** The blob needs an image MIME type: browsers will not guess one for SVG. */
  load: (index: number) => Promise<Blob>;
}

export interface ImageStageProps {
  /** Must be memoised: a new identity reloads the pages. */
  pages: ImagePages;
  name: string;
  fileSize: number;
}

/** A fixed scale, or a fit that follows the window. */
type Zoom = number | "width" | "page";

/** An image with fit, zoom, pan and rotate. Several pages scroll as one column. */
export function ImageStage(props: ImageStageProps) {
  return props.pages.count > 1 ? (
    <PageScroller {...props} />
  ) : (
    <SingleImage {...props} />
  );
}

function SingleImage({ pages, name, fileSize }: ImageStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [zoom, setZoom] = useState<Zoom>("page");
  const [rotation, setRotation] = useState(0);
  const viewport = useStageViewport(stageRef);
  const { panning, startPan } = useDragPan();

  const turned = natural && turnedSize(natural, rotation);
  // Never enlarges: a small icon stretched to the window is only blurry.
  const fitWidth = turned ? Math.min(1, viewport.width / turned.width || 1) : 1;
  const fitPage = turned
    ? Math.min(fitWidth, viewport.height / turned.height || 1)
    : 1;
  const fitted = zoom === "width" ? fitWidth : fitPage;
  const scale = typeof zoom === "number" ? zoom : fitted;

  const zoomBy = useCallback(
    (factor: number) =>
      setZoom((current) =>
        clampScale((typeof current === "number" ? current : fitted) * factor),
      ),
    [fitted],
  );
  const zoomIn = useCallback(() => zoomBy(ZOOM_STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy]);
  useWheelZoom({ ref: stageRef, onZoomIn: zoomIn, onZoomOut: zoomOut });
  const toggleFit = () => setZoom(typeof zoom === "number" ? "page" : 1);
  const barReady = usePageBarBridge({
    pageIndex: 0,
    pageCount: 1,
    scale,
    rotation,
    goTo: () => undefined,
    zoomBy,
    zoomTo: setZoom,
    fitWidth: () => setZoom("width"),
    fitPage: () => setZoom("page"),
    rotateTo: setRotation,
  });

  const pannable =
    turned !== null &&
    (Math.floor(turned.width * scale) > viewport.width ||
      Math.floor(turned.height * scale) > viewport.height);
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
        data-pannable={pannable || undefined}
        data-panning={panning || undefined}
        tabIndex={0}
        role="region"
        aria-label={name}
        onPointerDown={pannable ? startPan : undefined}
        onDoubleClick={toggleFit}
      >
        <PageImage
          pages={pages}
          index={0}
          alt={name}
          natural={natural}
          onSize={(_, size) => setNatural(size)}
          scale={scale}
          rotation={rotation}
        />
      </div>
      {barReady && <PdfViewerToolbarDock />}
    </div>
  );
}
