import { useState, useEffect, useRef } from "react";
import { Box, ScrollArea, Text } from "@mantine/core";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { useTranslation } from "react-i18next";
import { useViewer } from "@editor/contexts/ViewerContext";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { Icon } from "@editor/ui/Icon";
import "@editor/components/viewer/SidebarBase.css";

/** A narrow strip: it only has to show which page is which. */
export const THUMBNAIL_SIDEBAR_WIDTH_REM = 7.5;

interface ThumbnailSidebarProps {
  visible: boolean;
  onToggle: () => void;
  activeFileId?: string | null;
  /** Room left at the edge for the panel the strip sits beside. */
  rightOffsetRem?: number;
}

export function ThumbnailSidebar({
  visible,
  onToggle,
  activeFileId,
  rightOffsetRem = 0,
}: ThumbnailSidebarProps) {
  const { t } = useTranslation();
  const {
    getScrollState,
    scrollActions,
    getThumbnailAPI,
    registerImmediateScrollUpdate,
  } = useViewer();
  const [thumbnails, setThumbnails] = useState<{ [key: number]: string }>({});

  const scrollState = getScrollState();
  const thumbnailAPI = getThumbnailAPI();

  // getScrollState() is a snapshot taken at render, so the page being read is
  // followed through the scroll notifier instead.
  const [currentPage, setCurrentPage] = useState(scrollState.currentPage);
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  useEffect(
    () => registerImmediateScrollUpdate((page) => setCurrentPage(page)),
    [registerImmediateScrollUpdate],
  );
  useEffect(() => {
    setCurrentPage(scrollState.currentPage);
  }, [scrollState.currentPage]);

  // Clear thumbnails when active file changes
  useEffect(() => {
    // Revoke old blob URLs to prevent memory leaks
    Object.values(thumbnails).forEach((thumbUrl) => {
      if (typeof thumbUrl === "string" && thumbUrl.startsWith("blob:")) {
        URL.revokeObjectURL(thumbUrl);
      }
    });
    setThumbnails({});
  }, [activeFileId]);

  // Keep a ref to thumbnails for cleanup on unmount
  const thumbnailsRef = useRef(thumbnails);
  useEffect(() => {
    thumbnailsRef.current = thumbnails;
  }, [thumbnails]);

  // Clear thumbnails when sidebar closes and revoke blob URLs to prevent memory leaks
  useEffect(() => {
    if (!visible) {
      Object.values(thumbnailsRef.current).forEach((thumbUrl) => {
        // Only revoke if it's a blob URL (not 'error')
        if (typeof thumbUrl === "string" && thumbUrl.startsWith("blob:")) {
          URL.revokeObjectURL(thumbUrl);
        }
      });
      setThumbnails({});
    }
  }, [visible]);

  // Cleanup all blob URLs on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      Object.values(thumbnailsRef.current).forEach((thumbUrl) => {
        if (typeof thumbUrl === "string" && thumbUrl.startsWith("blob:")) {
          URL.revokeObjectURL(thumbUrl);
        }
      });
    };
  }, []);

  // Generate thumbnails when sidebar becomes visible
  useEffect(() => {
    if (!visible || scrollState.totalPages === 0) return;
    if (!thumbnailAPI) return;

    let isCancelled = false;

    const generateThumbnails = async () => {
      const allPages = Array.from(
        { length: scrollState.totalPages },
        (_, i) => i,
      );
      const startPage = currentPageRef.current - 1;

      // Group pages by priority:
      // 1. Current page
      // 2. Visible neighbors (current +/- 3)
      // 3. Everything else
      const prioritized = [
        ...allPages.filter((i) => i === startPage),
        ...allPages.filter(
          (i) => i !== startPage && Math.abs(i - startPage) <= 3,
        ),
        ...allPages.filter((i) => Math.abs(i - startPage) > 3),
      ];

      const CONCURRENCY_LIMIT = 3;
      const queue = [...prioritized];

      const processNext = async () => {
        if (queue.length === 0 || isCancelled) return;
        const pageIndex = queue.shift()!;

        if (thumbnailsRef.current[pageIndex]) {
          await processNext();
          return;
        }

        try {
          const thumbTask = thumbnailAPI.renderThumb(pageIndex, 1.0);
          const thumbBlob = await thumbTask.toPromise();
          if (isCancelled) {
            // If cancelled during generation, revoke the new URL
            return;
          }
          const thumbUrl = URL.createObjectURL(thumbBlob);

          setThumbnails((prev) => ({
            ...prev,
            [pageIndex]: thumbUrl,
          }));
        } catch (error) {
          console.error(
            "Failed to generate thumbnail for page",
            pageIndex + 1,
            error,
          );
          if (!isCancelled) {
            setThumbnails((prev) => ({
              ...prev,
              [pageIndex]: "error",
            }));
          }
        }

        await processNext();
      };

      // Start initial concurrent batch
      const workers = Array.from({ length: CONCURRENCY_LIMIT }, () =>
        processNext(),
      );
      await Promise.all(workers);
    };

    generateThumbnails();

    return () => {
      isCancelled = true;
    };
  }, [visible, scrollState.totalPages, thumbnailAPI]);

  const handlePageClick = (pageIndex: number) => {
    const pageNumber = pageIndex + 1; // Convert to 1-based
    scrollActions.scrollToPage(pageNumber);
  };

  return (
    <>
      {/* Thumbnail Sidebar */}
      {visible && (
        <Box
          className="sidebar-base"
          style={{
            position: "fixed",
            right: `${rightOffsetRem}rem`,
            top: 0,
            bottom: 0,
            width: `${THUMBNAIL_SIDEBAR_WIDTH_REM}rem`,
            zIndex: 998,
          }}
        >
          <div className="sidebar-base__header">
            <div className="sidebar-base__header-title">
              <span className="sidebar-base__header-icon">
                <Icon name="list" size={20} />
              </span>
              <Text
                fw={600}
                size="sm"
                tt="uppercase"
                lts={0.5}
                style={{ flex: 1 }}
              >
                {t("viewer.thumbnails.title", "Pages")}
              </Text>
            </div>
            <ActionIcon
              variant="tertiary"
              accent="neutral"
              size="sm"
              onClick={onToggle}
              aria-label={t(
                "viewer.thumbnails.closeSidebar",
                "Close thumbnails sidebar",
              )}
              title={t(
                "viewer.thumbnails.closeSidebar",
                "Close thumbnails sidebar",
              )}
            >
              <Icon name="x" size="1.1rem" />
            </ActionIcon>
          </div>
          {/* Thumbnails Container */}
          <ScrollArea style={{ flex: 1 }}>
            <Box p="sm">
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                }}
              >
                {Array.from(
                  { length: scrollState.totalPages },
                  (_, pageIndex) => (
                    <Box
                      key={pageIndex}
                      role="button"
                      tabIndex={0}
                      aria-current={
                        currentPage === pageIndex + 1
                          ? "page"
                          : undefined
                      }
                      onClick={() => handlePageClick(pageIndex)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handlePageClick(pageIndex);
                        }
                      }}
                      style={{
                        cursor: "pointer",
                        borderRadius: "8px",
                        padding: "8px",
                        backgroundColor:
                          currentPage === pageIndex + 1
                            ? "var(--color-primary-100)"
                            : "transparent",
                        border:
                          currentPage === pageIndex + 1
                            ? "2px solid var(--color-primary-500)"
                            : "2px solid transparent",
                        transition: "all 0.2s ease",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: "8px",
                      }}
                      onMouseEnter={(e) => {
                        if (currentPage !== pageIndex + 1) {
                          e.currentTarget.style.backgroundColor =
                            "var(--c-hover)";
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (currentPage !== pageIndex + 1) {
                          e.currentTarget.style.backgroundColor = "transparent";
                        }
                      }}
                    >
                      {/* Thumbnail Image */}
                      {thumbnails[pageIndex] &&
                      thumbnails[pageIndex] !== "error" ? (
                        <PrivateContent>
                          <img
                            src={thumbnails[pageIndex]}
                            alt={t(
                              "viewer.thumbnails.thumbnailAlt",
                              "Page {{page}} thumbnail",
                              { page: pageIndex + 1 },
                            )}
                            style={{
                              maxWidth: "100%",
                              height: "auto",
                              borderRadius: "4px",
                              boxShadow: "0 2px 4px rgba(0, 0, 0, 0.1)",
                              border: "1px solid var(--c-border-subtle)",
                            }}
                          />
                        </PrivateContent>
                      ) : thumbnails[pageIndex] === "error" ? (
                        <div
                          style={{
                            width: "100%",
                            aspectRatio: "11.5 / 15",
                            backgroundColor: "var(--color-red-50)",
                            border: "1px solid var(--color-red-200)",
                            borderRadius: "4px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "var(--color-red-500)",
                            fontSize: "12px",
                          }}
                        >
                          {t("viewer.thumbnails.failed", "Failed")}
                        </div>
                      ) : (
                        <div
                          style={{
                            width: "100%",
                            aspectRatio: "11.5 / 15",
                            backgroundColor: "var(--c-surface-sunken)",
                            border: "1px solid var(--c-border-subtle)",
                            borderRadius: "4px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "var(--c-text-subtle)",
                            fontSize: "12px",
                          }}
                        >
                          {t("loading", "Loading...")}
                        </div>
                      )}

                      {/* Page Number */}
                      <div
                        style={{
                          fontSize: "12px",
                          fontWeight: 500,
                          color:
                            currentPage === pageIndex + 1
                              ? "var(--c-accent-fg, var(--c-primary))"
                              : "var(--c-text-subtle)",
                        }}
                      >
                        {t("viewer.thumbnails.pageNumber", "Page {{page}}", {
                          page: pageIndex + 1,
                        })}
                      </div>
                    </Box>
                  ),
                )}
              </div>
            </Box>
          </ScrollArea>
        </Box>
      )}
    </>
  );
}
