import { useTranslation } from "react-i18next";
import { TrackPage } from "@editor/components/pageTracks/types";
import {
  TrackThumbnailStore,
  useTrackThumbnail,
} from "@editor/components/pageTracks/hooks/useTrackThumbnails";
import { tileSizeVars } from "@editor/components/pageTracks/constants";
import { PageImage } from "@editor/components/pageTracks/TrackPageTile";
import styles from "@editor/components/pageTracks/PageTracks.module.css";

interface PageDragPreviewProps {
  /** The page the pointer picked up. */
  page: TrackPage;
  /** How many pages move with it, itself included. */
  count: number;
  thumbnails: TrackThumbnailStore;
  zoom: number;
}

/** The page under the pointer during a drag, stacked when it carries others. */
export function PageDragPreview({
  page,
  count,
  thumbnails,
  zoom,
}: PageDragPreviewProps) {
  const { t } = useTranslation();
  const thumbnail = useTrackThumbnail(thumbnails, page);
  const stacked = count > 1;
  return (
    <div
      className={[styles.dragPreview, stacked ? styles.dragStacked : ""]
        .filter(Boolean)
        .join(" ")}
      style={tileSizeVars(zoom)}
      data-testid="page-drag-preview"
      data-stacked={stacked || undefined}
    >
      <div className={styles.thumbBox}>
        <div className={styles.pageShadow}>
          <PageImage page={page} thumbnail={thumbnail} />
        </div>
        {stacked && (
          <div className={styles.dragBadge}>
            {t("pageTracks.dragging", "{{count}} pages", { count })}
          </div>
        )}
      </div>
    </div>
  );
}
