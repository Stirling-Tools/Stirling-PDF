import { purview } from "@editor/services/purview";
import { useEffect, useState } from "react";
import { Modal, Loader, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { useFileSelectors } from "@editor/contexts/FileContext";
import { thumbnailGenerationService } from "@editor/services/thumbnailGenerationService";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import {
  TrackPage,
  isSourcePage,
  sourcePageKey,
} from "@editor/components/pageTracks/types";
import { isPageImage } from "@editor/components/pageTracks/trackFileKind";
import { BlankPagePreview } from "@editor/components/pageTracks/BlankPagePreview";
import { TrackThumbnailStore } from "@editor/components/pageTracks/hooks/useTrackThumbnails";
import styles from "@editor/components/pageTracks/PageTracks.module.css";

interface TrackPageViewModalProps {
  /** The track's pages, so the modal can page through them. */
  pages: TrackPage[];
  /** Index into `pages` of the page currently shown. */
  index: number;
  onIndexChange: (index: number) => void;
  /** The tile thumbnail store, for an instant low-res placeholder per page. */
  thumbnails: TrackThumbnailStore;
  onClose: () => void;
}

// Rendered above the tile scale so the page reads as a full-screen preview
// rather than a blown-up thumbnail.
const PREVIEW_SCALE = 2;

/**
 * A large preview of one page, with previous/next paging through its track.
 * Renders the source page at high resolution on open (and on each move),
 * showing the low-res tile thumbnail meanwhile. Rotation is applied in CSS on
 * an unrotated render, matching how the tiles draw the page.
 */
export function TrackPageViewModal({
  pages,
  index,
  onIndexChange,
  thumbnails,
  onClose,
}: TrackPageViewModalProps) {
  const { t } = useTranslation();
  const selectors = useFileSelectors();
  const [hiRes, setHiRes] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const page = pages[index];
  const total = pages.length;
  const hasPrev = index > 0;
  const hasNext = index < total - 1;

  useEffect(() => {
    if (!page || !isSourcePage(page)) return;
    let cancelled = false;
    setHiRes(null);
    setFailed(false);
    const stored = selectors.getFile(page.sourceFileId);
    if (!stored) {
      setFailed(true);
      return;
    }
    const file = purview()?.workingCopyOf(stored) ?? stored;
    if (isPageImage(file)) {
      const url = URL.createObjectURL(file);
      setHiRes(url);
      return () => URL.revokeObjectURL(url);
    }
    void (async () => {
      try {
        const [result] = await thumbnailGenerationService.generateThumbnails(
          page.sourceFileId,
          file,
          [page.sourcePageNumber],
          { scale: PREVIEW_SCALE, quality: 0.92 },
        );
        if (cancelled) return;
        if (result?.success && result.thumbnail) setHiRes(result.thumbnail);
        else setFailed(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectors, page]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && index > 0) {
        event.preventDefault();
        onIndexChange(index - 1);
      } else if (event.key === "ArrowRight" && index < total - 1) {
        event.preventDefault();
        onIndexChange(index + 1);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, total, onIndexChange]);

  if (!page) return null;

  const src = isSourcePage(page)
    ? (hiRes ?? thumbnails.get(sourcePageKey(page)))
    : null;
  const quarterTurn = page.rotation === 90 || page.rotation === 270;
  const prevLabel = t("pageTracks.prevPage", "Previous page");
  const nextLabel = t("pageTracks.nextPage", "Next page");

  return (
    <Modal
      opened
      onClose={onClose}
      centered
      size="auto"
      title={t("pageTracks.pagePosition", "Page {{number}} of {{total}}", {
        number: index + 1,
        total,
      })}
    >
      <div className={styles.pageViewBody}>
        <Tooltip content={prevLabel}>
          <ActionIcon
            className={styles.pageViewNav}
            variant="quiet"
            aria-label={prevLabel}
            disabled={!hasPrev}
            onClick={() => onIndexChange(index - 1)}
          >
            <Icon name="chevron-left" size="1.75rem" />
          </ActionIcon>
        </Tooltip>

        <div className={styles.pageViewStage}>
          {page.kind === "blank" ? (
            <BlankPagePreview page={page} placement="view" />
          ) : src ? (
            <PrivateContent>
              <img
                className={[
                  styles.pageViewImage,
                  quarterTurn ? styles.pageViewQuarter : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                src={src}
                alt=""
                style={{ transform: `rotate(${page.rotation}deg)` }}
              />
            </PrivateContent>
          ) : failed ? (
            <Text c="dimmed" size="sm">
              {t("pageTracks.viewError", "Couldn't render this page")}
            </Text>
          ) : (
            <Loader />
          )}
        </div>

        <Tooltip content={nextLabel}>
          <ActionIcon
            className={styles.pageViewNav}
            variant="quiet"
            aria-label={nextLabel}
            disabled={!hasNext}
            onClick={() => onIndexChange(index + 1)}
          >
            <Icon name="chevron-right" size="1.75rem" />
          </ActionIcon>
        </Tooltip>
      </div>
    </Modal>
  );
}

export default TrackPageViewModal;
