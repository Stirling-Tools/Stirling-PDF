import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useThumbnailGeneration } from "@editor/hooks/useThumbnailGeneration";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import {
  QuickPositionGrid,
  type GridPosition,
} from "@editor/components/shared/QuickPositionGrid";
import {
  visiblePageSize,
  visibleStampRect,
  type PdfBox,
  type StampPosition,
} from "@editor/services/signatureFieldLayout";
import styles from "@editor/components/tools/certSign/SignaturePositionPreview.module.css";

// QuickPositionGrid numbers its tiles row by row from the top left.
const TILE_OF: Record<StampPosition, GridPosition> = {
  "top-left": 1,
  "top-center": 2,
  "top-right": 3,
  "middle-left": 4,
  center: 5,
  "middle-right": 6,
  "bottom-left": 7,
  "bottom-center": 8,
  "bottom-right": 9,
};
const POSITION_OF: Record<GridPosition, StampPosition> = {
  1: "top-left",
  2: "top-center",
  3: "top-right",
  4: "middle-left",
  5: "center",
  6: "middle-right",
  7: "bottom-left",
  8: "bottom-center",
  9: "bottom-right",
};

interface SignaturePositionPreviewProps {
  file: File;
  /** 1-based. */
  pageNumber: number;
  cropBox: PdfBox;
  rotation: number;
  value: StampPosition;
  onChange: (position: StampPosition) => void;
  /** The stamp as it will be drawn, shown at the chosen spot. */
  stampPreview: string | null;
  disabled?: boolean;
}

/** The chosen page, faded, with Add Stamp's nine-tile grid over it and the signature in place. */
export function SignaturePositionPreview({
  file,
  pageNumber,
  cropBox,
  rotation,
  value,
  onChange,
  stampPreview,
  disabled = false,
}: SignaturePositionPreviewProps) {
  const { t } = useTranslation();
  const thumbnail = usePageThumbnail(file, pageNumber);
  const page = visiblePageSize(cropBox, rotation);
  const stamp = visibleStampRect(page.width, page.height, value);
  const labels = [
    t("certSign.appearance.position.topLeft", "Top left"),
    t("certSign.appearance.position.topCenter", "Top center"),
    t("certSign.appearance.position.topRight", "Top right"),
    t("certSign.appearance.position.middleLeft", "Middle left"),
    t("certSign.appearance.position.center", "Center"),
    t("certSign.appearance.position.middleRight", "Middle right"),
    t("certSign.appearance.position.bottomLeft", "Bottom left"),
    t("certSign.appearance.position.bottomCenter", "Bottom center"),
    t("certSign.appearance.position.bottomRight", "Bottom right"),
  ];

  return (
    <div
      className={styles.page}
      style={{ aspectRatio: `${page.width} / ${page.height}` }}
      role="group"
      aria-label={t(
        "certSign.appearance.position.title",
        "Position on the page",
      )}
    >
      {thumbnail && (
        <PrivateContent>
          <img
            src={thumbnail}
            alt={t("addStamp.pagePreviewAlt", "Page preview")}
            className={styles.thumbnail}
            draggable={false}
          />
        </PrivateContent>
      )}
      {stampPreview && (
        <div
          className={`${styles.stamp} ${privateContentClassName}`}
          style={{
            left: `${(stamp.x / page.width) * 100}%`,
            bottom: `${(stamp.y / page.height) * 100}%`,
            width: `${(stamp.width / page.width) * 100}%`,
            height: `${(stamp.height / page.height) * 100}%`,
          }}
        >
          <img src={stampPreview} alt="" />
        </div>
      )}
      <QuickPositionGrid
        selected={TILE_OF[value]}
        onSelect={(tile) => onChange(POSITION_OF[tile])}
        labels={labels}
        disabled={disabled}
      />
    </div>
  );
}

function usePageThumbnail(file: File, pageNumber: number): string | null {
  const { requestThumbnail } = useThumbnailGeneration();
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const pageId = `${file.name}:${file.size}:${file.lastModified}:page:${pageNumber}`;
    requestThumbnail(pageId, file, pageNumber)
      .then((url) => {
        if (active) setThumbnail(url);
      })
      .catch(() => {
        if (active) setThumbnail(null);
      });
    return () => {
      active = false;
    };
  }, [file, pageNumber, requestThumbnail]);
  return thumbnail;
}
