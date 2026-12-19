import { memo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@mantine/core";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import { useInteractionManagerCapability } from "@embedpdf/plugin-interaction-manager/react";
import {
  Z_INDEX_SIGNATURE_OVERLAY,
  Z_INDEX_SIGNATURE_OVERLAY_DELETE,
  Z_INDEX_SIGNATURE_OVERLAY_HANDLE,
} from "@editor/styles/zIndex";
import type { SignaturePreview } from "@editor/components/viewer/viewerTypes";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { getLocalPoint } from "@editor/tools/formFill/usePageScale";

const DEFAULT_COLOR = "rgb(0, 122, 204)";
const RESIZE_HANDLES = [
  { position: "nw", cursor: "nw-resize", top: -4, left: -4 },
  { position: "ne", cursor: "ne-resize", top: -4, right: -4 },
  { position: "sw", cursor: "sw-resize", bottom: -4, left: -4 },
  { position: "se", cursor: "se-resize", bottom: -4, right: -4 },
] as const;

export interface SignaturePreviewLayerProps {
  pageIndex: number;
  pageWidth: number;
  pageHeight: number;
  /** The page's own /Rotate in clockwise quarter turns; previews live in that displayed orientation. */
  pageRotation?: number;
  /** Extra clockwise quarter turns from rotating the view. */
  viewRotation?: number;
  /** All previews across all pages; this layer renders only those matching pageIndex. */
  previews: SignaturePreview[];
  /** If true, previews cannot be moved, resized, or deleted. */
  readOnly: boolean;
  /** When true (and not readOnly), clicking the page places a new preview. */
  placementMode: boolean;
  /** Base64 PNG used for placement / ghost preview. */
  placementData?: string;
  /** Signature type assigned to newly placed previews. */
  placementType?: "canvas" | "image" | "text";
  /** Transient drag updates must be followed by a committed update on release. */
  onChange: (previews: SignaturePreview[], transient?: boolean) => void;
  /** Currently selected preview id (managed by the parent layer). */
  selectedId?: string | null;
  /** Notifies the parent when a preview is selected (used for deleteSelected/hasSelected). */
  onSelect?: (id: string | null) => void;
}

/** Per-page signature previews (place, drag, resize, delete) as fractions of the page shown with
 * its /Rotate, which is how the signing backend reads them. */
export const SignaturePreviewLayer = memo(function SignaturePreviewLayer({
  pageIndex,
  pageWidth: unrotatedWidth,
  pageHeight: unrotatedHeight,
  pageRotation = 0,
  viewRotation = 0,
  previews,
  readOnly,
  placementMode,
  placementData,
  placementType,
  onChange,
  selectedId,
  onSelect,
}: SignaturePreviewLayerProps) {
  const { t } = useTranslation();
  const { provides: interactionManager } = useInteractionManagerCapability();

  // Track if a drag operation just occurred to prevent click from firing.
  const isDraggingRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const quarterTurn = pageRotation % 2 === 1;
  const pageWidth = quarterTurn ? unrotatedHeight : unrotatedWidth;
  const pageHeight = quarterTurn ? unrotatedWidth : unrotatedHeight;
  // Pointer in the displayed page's pixel space; only the view rotation is left to undo.
  const localPoint = (e: { clientX: number; clientY: number }) =>
    getLocalPoint(e, rootRef.current, viewRotation);

  // Track cursor position over this page for the ghost hover preview.
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(
    null,
  );

  const pauseInteraction = () => interactionManager?.pause();
  const resumeInteraction = () => interactionManager?.resume();
  const canPlace = !readOnly && placementMode && Boolean(placementData);

  const pagePreviews = previews.filter(
    (preview) => preview.pageIndex === pageIndex,
  );

  const handlePlaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDraggingRef.current) return;
    if (readOnly || !placementMode || !placementData) return;

    const point = localPoint(e);
    // Store as fractions (0–1) of the rendered page so overlays remain correct
    // at any zoom level.
    const sigWidth = 150 / pageWidth;
    const sigHeight = 75 / pageHeight;
    const rawX = point.x / pageWidth;
    const rawY = point.y / pageHeight;
    const x = Math.max(0, Math.min(rawX - sigWidth / 2, 1 - sigWidth));
    const y = Math.max(0, Math.min(rawY - sigHeight / 2, 1 - sigHeight));

    const newPreview: SignaturePreview = {
      id: `sig-preview-${Date.now()}-${Math.random()}`,
      pageIndex,
      x,
      y,
      width: sigWidth,
      height: sigHeight,
      signatureData: placementData,
      signatureType: placementType ?? "image",
    };
    onChange([...previews, newPreview]);
    onSelect?.(newPreview.id);
  };

  return (
    <div
      ref={rootRef}
      data-signature-preview-page={pageIndex}
      style={{
        position: "absolute",
        // Counter-rotates the enclosing <Rotate> by the page's /Rotate, so this frame is the displayed page.
        left: (unrotatedWidth - pageWidth) / 2,
        top: (unrotatedHeight - pageHeight) / 2,
        width: pageWidth,
        height: pageHeight,
        transform: pageRotation
          ? `rotate(${-90 * pageRotation}deg)`
          : undefined,
        // The transform makes a stacking context; lift it above SignatureFieldOverlay.
        zIndex: pageRotation ? Z_INDEX_SIGNATURE_OVERLAY : undefined,
        cursor: canPlace ? "crosshair" : "default",
        // Let clicks fall through to the page except in placement mode, where we
        // need to capture click-to-place. Individual previews opt back in below.
        pointerEvents: canPlace ? "auto" : "none",
      }}
      onMouseMove={canPlace ? (e) => setCursorPos(localPoint(e)) : undefined}
      onMouseLeave={() => setCursorPos(null)}
      onClick={canPlace ? handlePlaceClick : undefined}
    >
      {pagePreviews.map((preview) => {
        if (!preview.signatureData) return null;
        const color = preview.color ?? DEFAULT_COLOR;
        const colorOpacity = (opacity: number) =>
          color.startsWith("rgb(")
            ? color.replace("rgb(", "rgba(").replace(")", `, ${opacity})`)
            : color;
        return (
          <Tooltip
            key={preview.id}
            label={<PrivateContent>{preview.participantName}</PrivateContent>}
            position="top"
            withArrow
            disabled={!preview.participantName}
          >
            <div
              style={{
                position: "absolute",
                left: preview.x * pageWidth,
                top: preview.y * pageHeight,
                width: preview.width * pageWidth,
                height: preview.height * pageHeight,
                border: readOnly
                  ? `1px dashed ${colorOpacity(0.4)}`
                  : `2px solid ${color}`,
                boxShadow: readOnly ? "none" : `0 0 10px ${colorOpacity(0.5)}`,
                cursor: readOnly ? "default" : "move",
                zIndex: Z_INDEX_SIGNATURE_OVERLAY,
                backgroundColor: readOnly
                  ? "transparent"
                  : "rgba(255, 255, 255, 0.1)",
                pointerEvents: "auto",
              }}
            >
              {/* Delete button - only show when not read-only */}
              {!readOnly && (
                <ActionIcon
                  size="sm"
                  shape="circle"
                  variant="primary"
                  accent="danger"
                  style={{
                    position: "absolute",
                    top: -10,
                    right: -10,
                    zIndex: Z_INDEX_SIGNATURE_OVERLAY_DELETE,
                    pointerEvents: "auto",
                    boxShadow: "0 1px 4px rgba(0,0,0,0.25)",
                    border: "2px solid white",
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(previews.filter((p) => p.id !== preview.id));
                    if (selectedId === preview.id) onSelect?.(null);
                  }}
                  aria-label={t("viewer.signature.delete", "Delete signature")}
                >
                  <Icon name="x" size={"0.8rem"} />
                </ActionIcon>
              )}

              <div
                style={{
                  width: "100%",
                  height: "100%",
                  pointerEvents: readOnly ? "none" : "auto",
                }}
                onPointerDown={
                  readOnly
                    ? undefined
                    : (e) => {
                        if ((e.target as HTMLElement).dataset.resizeHandle)
                          return;
                        e.stopPropagation();
                        e.preventDefault();
                        onSelect?.(preview.id);
                        const el = e.currentTarget;
                        el.setPointerCapture(e.pointerId);
                        pauseInteraction();

                        const start = localPoint(e);
                        const startLeft = preview.x;
                        const startTop = preview.y;
                        let latest = previews;

                        const handlePointerMove = (moveEvent: PointerEvent) => {
                          isDraggingRef.current = true;
                          const point = localPoint(moveEvent);
                          const deltaX = (point.x - start.x) / pageWidth;
                          const deltaY = (point.y - start.y) / pageHeight;
                          latest = previews.map((p) =>
                            p.id === preview.id
                              ? {
                                  ...p,
                                  x: startLeft + deltaX,
                                  y: startTop + deltaY,
                                }
                              : p,
                          );
                          onChange(latest, true);
                        };

                        const handlePointerUp = (upEvent: PointerEvent) => {
                          el.removeEventListener(
                            "pointermove",
                            handlePointerMove,
                          );
                          el.removeEventListener("pointerup", handlePointerUp);
                          el.removeEventListener(
                            "pointercancel",
                            handlePointerUp,
                          );
                          el.releasePointerCapture(upEvent.pointerId);
                          onChange(
                            upEvent.type === "pointercancel"
                              ? previews
                              : latest,
                          );
                          resumeInteraction();
                          window.getSelection()?.removeAllRanges();
                          setTimeout(() => {
                            isDraggingRef.current = false;
                          }, 10);
                        };

                        el.addEventListener("pointermove", handlePointerMove);
                        el.addEventListener("pointerup", handlePointerUp);
                        el.addEventListener("pointercancel", handlePointerUp);
                      }
                }
              >
                <img
                  src={preview.signatureData}
                  alt={t("viewer.signature.previewAlt", "Signature preview")}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "contain",
                    pointerEvents: "none",
                  }}
                />

                {/* Resize handles */}
                {!readOnly &&
                  RESIZE_HANDLES.map((handle) => (
                    <div
                      key={handle.position}
                      data-resize-handle="true"
                      style={{
                        position: "absolute",
                        width: 8,
                        height: 8,
                        backgroundColor: color,
                        border: "1px solid white",
                        cursor: handle.cursor,
                        zIndex: Z_INDEX_SIGNATURE_OVERLAY_HANDLE,
                        ...("top" in handle && handle.top !== undefined
                          ? { top: handle.top }
                          : {}),
                        ...("bottom" in handle && handle.bottom !== undefined
                          ? { bottom: handle.bottom }
                          : {}),
                        ...("left" in handle && handle.left !== undefined
                          ? { left: handle.left }
                          : {}),
                        ...("right" in handle && handle.right !== undefined
                          ? { right: handle.right }
                          : {}),
                      }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        onSelect?.(preview.id);
                        const el = e.currentTarget;
                        el.setPointerCapture(e.pointerId);
                        pauseInteraction();

                        const start = localPoint(e);
                        const startWidth = preview.width;
                        const startHeight = preview.height;
                        const startLeft = preview.x;
                        const startTop = preview.y;
                        let latest = previews;

                        const handlePointerMove = (moveEvent: PointerEvent) => {
                          isDraggingRef.current = true;
                          const point = localPoint(moveEvent);
                          const deltaX = (point.x - start.x) / pageWidth;
                          const deltaY = (point.y - start.y) / pageHeight;

                          let newWidth = startWidth;
                          let newHeight = startHeight;
                          let newX = startLeft;
                          let newY = startTop;

                          // Min sizes as fractions: 50px / pageWidth, 25px / pageHeight
                          const minW = 50 / pageWidth;
                          const minH = 25 / pageHeight;

                          if (handle.position.includes("e")) {
                            newWidth = Math.max(minW, startWidth + deltaX);
                          }
                          if (handle.position.includes("w")) {
                            newWidth = Math.max(minW, startWidth - deltaX);
                            newX = startLeft + (startWidth - newWidth);
                          }
                          if (handle.position.includes("s")) {
                            newHeight = Math.max(minH, startHeight + deltaY);
                          }
                          if (handle.position.includes("n")) {
                            newHeight = Math.max(minH, startHeight - deltaY);
                            newY = startTop + (startHeight - newHeight);
                          }

                          // Keep the box on-page (mirrors the placement clamp).
                          newWidth = Math.min(newWidth, 1);
                          newHeight = Math.min(newHeight, 1);
                          newX = Math.max(0, Math.min(newX, 1 - newWidth));
                          newY = Math.max(0, Math.min(newY, 1 - newHeight));

                          latest = previews.map((p) =>
                            p.id === preview.id
                              ? {
                                  ...p,
                                  x: newX,
                                  y: newY,
                                  width: newWidth,
                                  height: newHeight,
                                }
                              : p,
                          );
                          onChange(latest, true);
                        };

                        const handlePointerUp = (upEvent: PointerEvent) => {
                          el.removeEventListener(
                            "pointermove",
                            handlePointerMove,
                          );
                          el.removeEventListener("pointerup", handlePointerUp);
                          el.removeEventListener(
                            "pointercancel",
                            handlePointerUp,
                          );
                          el.releasePointerCapture(upEvent.pointerId);
                          onChange(
                            upEvent.type === "pointercancel"
                              ? previews
                              : latest,
                          );
                          resumeInteraction();
                          window.getSelection()?.removeAllRanges();
                          setTimeout(() => {
                            isDraggingRef.current = false;
                          }, 10);
                        };

                        el.addEventListener("pointermove", handlePointerMove);
                        el.addEventListener("pointerup", handlePointerUp);
                        el.addEventListener("pointercancel", handlePointerUp);
                      }}
                    />
                  ))}
              </div>
            </div>
          </Tooltip>
        );
      })}

      {/* Hover preview: ghost signature following cursor in placement mode */}
      {canPlace && cursorPos && (
        <img
          src={placementData}
          alt=""
          style={{
            position: "absolute",
            left: Math.max(0, Math.min(cursorPos.x - 75, pageWidth - 150)),
            top: Math.max(0, Math.min(cursorPos.y - 37.5, pageHeight - 75)),
            width: 150,
            height: 75,
            opacity: 0.6,
            pointerEvents: "none",
            objectFit: "contain",
            boxShadow:
              "0 0 0 1px rgba(30, 136, 229, 0.55), 0 6px 18px rgba(30, 136, 229, 0.25)",
            borderRadius: "4px",
            zIndex: Z_INDEX_SIGNATURE_OVERLAY + 1,
          }}
        />
      )}
    </div>
  );
});
