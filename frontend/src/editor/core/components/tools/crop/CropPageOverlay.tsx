import React, { useEffect, useRef, useState } from "react";
import { Box, Loader } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { PDFBounds } from "@editor/utils/cropCoordinates";
import { overlayPagePlacement } from "@editor/utils/cropPageOverlay";
import { pdfWorkerManager } from "@editor/services/pdfWorkerManager";

interface CropPageOverlayProps {
  file: File;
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
  pageNumbers,
  pdfBounds,
  style,
}) => {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const signal = { cancelled: false };
    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(pdfBounds.thumbnailWidth * pixelRatio);
    canvas.height = Math.round(pdfBounds.thumbnailHeight * pixelRatio);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "multiply";
    setRendering(true);

    const render = async () => {
      const pdf = await pdfWorkerManager.createDocument(
        await file.arrayBuffer(),
        { disableAutoFetch: true, disableStream: true, signal },
      );
      try {
        const pageCanvas = document.createElement("canvas");
        const pageContext = pageCanvas.getContext("2d");
        if (!pageContext) return;

        for (const pageNumber of pageNumbers) {
          if (signal.cancelled) return;
          const page = await pdf.getPage(pageNumber);
          const pageSize = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: pdfBounds.scale * pixelRatio,
          });
          pageCanvas.width = Math.round(viewport.width);
          pageCanvas.height = Math.round(viewport.height);
          await page.render({
            canvasContext: pageContext,
            viewport,
            canvas: pageCanvas,
          }).promise;
          page.cleanup();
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
        if (!signal.cancelled) {
          console.error("Failed to render crop page overlay:", error);
        }
      })
      .finally(() => {
        if (!signal.cancelled) setRendering(false);
      });

    return () => {
      signal.cancelled = true;
    };
  }, [file, pageNumbers, pdfBounds]);

  return (
    <Box style={style} aria-busy={rendering}>
      <canvas
        ref={canvasRef}
        data-testid="crop-page-overlay"
        aria-label={t(
          "crop.overlayPages.canvasLabel",
          "All selected pages blended together",
        )}
        role="img"
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          backgroundColor: "white",
        }}
      />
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
