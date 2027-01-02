import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { PageCrop, PageSize } from "@editor/components/pageTracks/types";
import {
  FULL_PAGE,
  cropAsSeen,
  cropFromSeen,
  isFullPage,
  moveCropCorner,
  seenSize,
  shareSeenCrop,
  unrotateDelta,
  type CropCorner,
  type SeenCrop,
} from "@editor/components/pageTracks/pageCrop";
import {
  useCropPreviewStore,
  useSelectionCropPreview,
} from "@editor/components/pageTracks/cropPreview";
import styles from "@editor/components/pageTracks/PageTracks.module.css";

interface PageCropFrameProps {
  /** The page's image, which the frame lies over and turns with. */
  image: HTMLImageElement | null;
  rotation: number;
  /** The page's size in points, before rotation; 0 x 0 when unknown. */
  size: PageSize;
  crop: PageCrop | undefined;
  /** A selected page's drag shows on every selected page, and is committed to all of them by the caller. */
  selected: boolean;
  /** A finished drag: the new crop, or null when it was dragged back to the whole page. */
  onCrop: (crop: PageCrop | null) => void;
}

interface Placement {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Drag {
  corner: CropCorner;
  pointerId: number;
  startX: number;
  startY: number;
  start: PageCrop;
}

const CORNERS: CropCorner[] = ["nw", "ne", "se", "sw"];

/**
 * The crop of one page: the kept area outlined with the rest dimmed, and
 * corner handles (shown on hover on a tile) that drag the crop in or out. Laid over the
 * image in the page's unrotated frame and turned with it, so a crop stays
 * on the same part of the page however the page is rotated.
 */
export function PageCropFrame({
  image,
  rotation,
  size,
  crop,
  selected,
  onCrop,
}: PageCropFrameProps) {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [live, setLiveState] = useState<PageCrop | null>(null);
  const previewStore = useCropPreviewStore();
  const shared = useSelectionCropPreview(selected);
  const sizeAsSeen = seenSize(size, rotation);
  const selectionPreview =
    shared && cropFromSeen(shareSeenCrop(shared, sizeAsSeen), rotation);
  const publishedRef = useRef<SeenCrop | null>(null);
  const setLive = (next: PageCrop | null) => {
    setLiveState(next);
    if (selected) {
      const preview = next && {
        crop: cropAsSeen(next, rotation),
        size: sizeAsSeen,
      };
      publishedRef.current = preview;
      previewStore?.set(preview);
    }
  };

  // Checked against the store rather than `selected`: the page can be
  // deselected mid-drag and still own the preview it published.
  const clearOwnPreview = () => {
    const published = publishedRef.current;
    publishedRef.current = null;
    if (published && previewStore?.get() === published) previewStore.set(null);
  };

  // A tile scrolled out of the list mid-drag unmounts with no pointer up;
  // without this the other selected pages keep showing its crop.
  useEffect(
    () => () => {
      const published = publishedRef.current;
      if (published && previewStore?.get() === published) {
        previewStore.set(null);
      }
    },
    [previewStore],
  );

  // The thumbnail is turned in CSS, so its layout size is the unrotated page
  // and its centre is the same turned or not.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const box = frame?.parentElement;
    if (!image || !box) {
      setPlacement(null);
      return;
    }
    const measure = () => {
      const imageRect = image.getBoundingClientRect();
      const boxRect = box.getBoundingClientRect();
      const width = image.offsetWidth;
      const height = image.offsetHeight;
      if (!width || !height) return;
      // A box still scaling in as its dialog opens is measured at that scale.
      const scale = boxRect.width / box.offsetWidth || 1;
      const centreX = imageRect.left + imageRect.width / 2 - boxRect.left;
      const centreY = imageRect.top + imageRect.height / 2 - boxRect.top;
      setPlacement({
        left: centreX / scale - width / 2,
        top: centreY / scale - height / 2,
        width,
        height,
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(image);
    image.addEventListener("load", measure);
    measure();
    return () => {
      observer.disconnect();
      image.removeEventListener("load", measure);
    };
  }, [image, rotation]);

  const shown = live ?? selectionPreview ?? crop ?? null;
  const area = shown ?? FULL_PAGE;

  const onPointerDown = (
    corner: CropCorner,
    event: ReactPointerEvent<HTMLSpanElement>,
  ) => {
    // The tile is a drag source and a selection toggle; neither should fire.
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      corner,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      start: area,
    };
    setLive(area);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !placement) return;
    const { dx, dy } = unrotateDelta(
      event.clientX - drag.startX,
      event.clientY - drag.startY,
      rotation,
    );
    setLive(
      moveCropCorner(
        drag.start,
        drag.corner,
        dx / placement.width,
        dy / placement.height,
      ),
    );
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const next = live;
    setLiveState(null);
    clearOwnPreview();
    if (next) onCrop(isFullPage(next) ? null : next);
  };

  // A cancelled gesture (the browser took the touch for a scroll, say) keeps
  // the crop the page had.
  const onPointerCancel = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setLiveState(null);
    clearOwnPreview();
  };

  const percent = (n: number) => `${n * 100}%`;
  const areaStyle = {
    left: percent(area.x),
    top: percent(area.y),
    width: percent(area.width),
    height: percent(area.height),
  };

  const frameStyle = placement
    ? {
        left: placement.left,
        top: placement.top,
        width: placement.width,
        height: placement.height,
        transform: `rotate(${rotation}deg)`,
      }
    : undefined;

  return (
    <>
      {shown && placement && (
        <div className={styles.cropShade} style={frameStyle}>
          <div style={areaStyle} />
        </div>
      )}
      <div
        ref={frameRef}
        className={styles.cropFrame}
        data-crop-frame
        data-cropped={Boolean(shown) || undefined}
        data-dragging={live ? true : undefined}
        data-previewing={!live && selectionPreview ? true : undefined}
        hidden={!placement}
        style={frameStyle}
      >
        <div className={styles.cropArea} style={areaStyle}>
          {CORNERS.map((corner) => (
            <span
              key={corner}
              className={styles.cropHandle}
              data-corner={corner}
              title={t("pageTracks.crop.handle", "Drag to crop the page")}
              aria-hidden
              onPointerDown={(event) => onPointerDown(corner, event)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onClick={(event) => event.stopPropagation()}
            />
          ))}
        </div>
      </div>
    </>
  );
}

export default PageCropFrame;
