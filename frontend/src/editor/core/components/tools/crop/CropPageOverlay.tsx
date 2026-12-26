import React, { useEffect, useRef, useState } from "react";
import { Box, Loader, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { PDFBounds } from "@editor/utils/cropCoordinates";
import { overlayPagePlacement } from "@editor/utils/cropPageOverlay";
import { pdfWorkerManager } from "@editor/services/pdfWorkerManager";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import type { RenderTask } from "pdfjs-dist";

interface CropPageOverlayProps {
  /** The PDF as the preview can read it: the decrypted copy of a protected file. */
  file: File;
  password?: string;
  /** One-based pages to blend, from {@link selectOverlayPages}. */
  pageNumbers: number[];
  /** Bounds of the first page: the preview and crop area are measured against it. */
  pdfBounds: PDFBounds;
  style?: React.CSSProperties;
}

/**
 * Every listed page drawn on one canvas with `multiply` blending: white paper stays
 * white and ink from any page shows through, so the preview covers the content of
 * the whole document instead of only the first page.
 */
const CropPageOverlay: React.FC<CropPageOverlayProps> = ({
  file,
  password,
  pageNumbers,
  pdfBounds,
  style,
}) => {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendering, setRendering] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      setRendering(false);
      setFailed(true);
      return;
    }

    const signal = { cancelled: false };
    let renderTask: RenderTask | null = null;
    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(pdfBounds.thumbnailWidth * pixelRatio);
    canvas.height = Math.round(pdfBounds.thumbnailHeight * pixelRatio);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "multiply";
    setRendering(true);
    setFailed(false);

    const render = async () => {
      const pdf = await pdfWorkerManager.createDocument(
        await file.arrayBuffer(),
        { disableAutoFetch: true, disableStream: true, password, signal },
      );
      try {
        const pageCanvas = document.createElement("canvas");
        const pageContext = pageCanvas.getContext("2d");
        if (!pageContext) throw new Error("No 2D context for the page canvas");

        for (const pageNumber of pageNumbers) {
          if (signal.cancelled) return;
          const page = await pdf.getPage(pageNumber);
          if (signal.cancelled) return;
          const pageSize = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: pdfBounds.scale * pixelRatio,
          });
          pageCanvas.width = Math.round(viewport.width);
          pageCanvas.height = Math.round(viewport.height);
          renderTask = page.render({
            canvasContext: pageContext,
            viewport,
            canvas: pageCanvas,
          });
          try {
            await renderTask.promise;
          } finally {
            renderTask = null;
            page.cleanup();
          }
          if (signal.cancelled) return;

          const placement = overlayPagePlacement(
            pageSize.width,
            pageSize.height,
            pdfBounds,
          );
          context.drawImage(
            pageCanvas,
            placement.x * pixelRatio,
            placement.y * pixelRatio,
          );
        }
      } finally {
        pdfWorkerManager.destroyDocument(pdf);
      }
    };

    render()
      .catch((error) => {
        if (signal.cancelled) return;
        console.error("Failed to render crop page overlay:", error);
        // A partial blend would pass for the whole document, so show none of it.
        context.clearRect(0, 0, canvas.width, canvas.height);
        setFailed(true);
      })
      .finally(() => {
        if (!signal.cancelled) setRendering(false);
      });

    return () => {
      signal.cancelled = true;
      // Frees the worker slot now rather than after a page nobody will see.
      renderTask?.cancel();
    };
  }, [file, password, pageNumbers, pdfBounds]);

  return (
    <Box style={style} aria-busy={rendering}>
      <PrivateContent>
        <canvas
          ref={canvasRef}
          data-testid="crop-page-overlay"
          aria-label={t(
            "crop.overlayPages.canvasLabel",
            "Selected pages blended together",
          )}
          role="img"
          style={{
            width: "100%",
            height: "100%",
            display: "block",
            backgroundColor: "white",
          }}
        />
      </PrivateContent>
      {failed && (
        <Text
          size="xs"
          c="dimmed"
          ta="center"
          role="alert"
          p="xs"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {t(
            "crop.overlayPages.renderFailed",
            "Some pages could not be rendered, so the overlay is not shown.",
          )}
        </Text>
      )}
      {rendering && (
        <Loader
          size="sm"
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
          }}
        />
      )}
    </Box>
  );
};

export default CropPageOverlay;
