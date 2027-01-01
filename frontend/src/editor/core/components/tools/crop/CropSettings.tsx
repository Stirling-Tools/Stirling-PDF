import { useState, useEffect, useMemo, type CSSProperties } from "react";
import { Stack, Text, Box, Group, Center, Checkbox } from "@mantine/core";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { CropParametersHook } from "@editor/hooks/tools/crop/useCropParameters";
import {
  useViewScopedFiles,
  useViewScopedFileStubs,
} from "@editor/hooks/tools/shared/useViewScopedFiles";
import CropAreaSelector from "@editor/components/tools/crop/CropAreaSelector";
import CropCoordinateInputs from "@editor/components/tools/crop/CropCoordinateInputs";
import CropPageSelection from "@editor/components/tools/crop/CropPageSelection";
import CropPageOverlay from "@editor/components/tools/crop/CropPageOverlay";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { DEFAULT_CROP_AREA } from "@editor/constants/cropConstants";
import { PAGE_SIZES } from "@editor/constants/pageSizeConstants";
import {
  calculatePDFBounds,
  PDFBounds,
  Rectangle,
} from "@editor/utils/cropCoordinates";
import {
  MAX_OVERLAY_PAGES,
  selectOverlayPages,
} from "@editor/utils/cropPageOverlay";
import { pdfWorkerManager } from "@editor/services/pdfWorkerManager";
import DocumentThumbnail from "@editor/components/shared/filePreview/DocumentThumbnail";
import { useReadablePdf } from "@editor/hooks/useReadablePdf";
import { useRightsManagedThumbnail } from "@editor/hooks/useRightsManagedPdf";

interface CropSettingsProps {
  parameters: CropParametersHook;
  disabled?: boolean;
}

const CONTAINER_SIZE = 250; // Fit within actual pane width

/** Bounds depend only on the page size, so keep the current object when the size is
 *  unchanged: a crop edit then does not restart the page overlay. */
const keepEqualBounds =
  (next: PDFBounds) =>
  (current: PDFBounds | null): PDFBounds =>
    current?.actualWidth === next.actualWidth &&
    current.actualHeight === next.actualHeight
      ? current
      : next;

const CropSettings = ({ parameters, disabled = false }: CropSettingsProps) => {
  const { t } = useTranslation();
  // Preview and measure the document the crop will actually apply to, so both
  // follow the viewer when the user switches files with the tool open.
  const [selectedStub = null] = useViewScopedFileStubs();
  const [selectedFile = null] = useViewScopedFiles();
  const readable = useReadablePdf(selectedFile);
  const decryptedThumbnail = useRightsManagedThumbnail(selectedStub?.id);

  const [pdfBounds, setPdfBounds] = useState<PDFBounds | null>(null);
  // Keyed by the file it was measured from: after a file switch the old count would
  // send the overlay pages the new file may not have.
  const [pageCount, setPageCount] = useState<{
    file: File;
    count: number;
  } | null>(null);
  const totalPages =
    readable && pageCount?.file === readable.file ? pageCount.count : 0;
  const [overlayAllPages, setOverlayAllPages] = useState(false);

  useEffect(() => {
    // A later run (another file, or a crop edit) supersedes this one.
    let cancelled = false;
    const loadPDFDimensions = async () => {
      if (!selectedStub || !selectedFile) {
        setPdfBounds(null);
        setPageCount(null);
        return;
      }
      if (!readable) {
        setPdfBounds(null);
        return;
      }

      try {
        const arrayBuffer = await readable.file.arrayBuffer();

        // Load PDF to get actual dimensions
        const pdf = await pdfWorkerManager.createDocument(arrayBuffer, {
          disableAutoFetch: true,
          disableStream: true,
          stopAtErrors: false,
          password: readable.password,
        });

        const numPages = pdf.numPages;
        let viewport;
        try {
          const firstPage = await pdf.getPage(1);
          viewport = firstPage.getViewport({ scale: 1 });
        } finally {
          pdfWorkerManager.destroyDocument(pdf);
        }

        const bounds = calculatePDFBounds(
          viewport.width,
          viewport.height,
          CONTAINER_SIZE,
          CONTAINER_SIZE,
        );
        if (cancelled) return;

        setPdfBounds(keepEqualBounds(bounds));
        setPageCount((current) =>
          current?.file === readable.file && current.count === numPages
            ? current
            : { file: readable.file, count: numPages },
        );

        // Initialize crop area to full PDF if parameters are still default
        if (parameters.parameters.cropArea === DEFAULT_CROP_AREA) {
          parameters.resetToFullPDF(bounds);
        }
      } catch (error) {
        if (cancelled) return;
        console.error("Failed to load PDF dimensions:", error);
        // Fallback to A4 dimensions if PDF loading fails
        const bounds = calculatePDFBounds(
          PAGE_SIZES.A4.width,
          PAGE_SIZES.A4.height,
          CONTAINER_SIZE,
          CONTAINER_SIZE,
        );
        setPdfBounds(keepEqualBounds(bounds));
        setPageCount(null);

        if (
          parameters.parameters.cropArea.width === PAGE_SIZES.A4.width &&
          parameters.parameters.cropArea.height === PAGE_SIZES.A4.height
        ) {
          parameters.resetToFullPDF(bounds);
        }
      }
    };

    loadPDFDimensions();
    return () => {
      cancelled = true;
    };
  }, [selectedStub, selectedFile, readable, parameters]);

  // Listen for tour events to set crop area
  useEffect(() => {
    const handleSetCropArea = (event: Event) => {
      const customEvent = event as CustomEvent<Rectangle>;
      if (customEvent.detail && pdfBounds) {
        parameters.setCropArea(customEvent.detail, pdfBounds);
      }
    };

    window.addEventListener("tour:setCropArea", handleSetCropArea);
    return () =>
      window.removeEventListener("tour:setCropArea", handleSetCropArea);
  }, [parameters, pdfBounds]);

  const pageSelection = parameters.parameters.pageNumbers;
  const overlayPages = useMemo(
    () =>
      overlayAllPages ? selectOverlayPages(pageSelection, totalPages) : [],
    [overlayAllPages, pageSelection, totalPages],
  );
  // Even a single selected page replaces the first-page thumbnail.
  const showOverlay = overlayAllPages && overlayPages.length > 0;

  // Current crop area
  const cropArea = parameters.getCropArea();

  // Handle crop area changes from the selector
  const handleCropAreaChange = (newCropArea: Rectangle) => {
    if (pdfBounds) {
      parameters.setCropArea(newCropArea, pdfBounds);
    }
  };

  // Handle manual coordinate input changes
  const handleCoordinateChange = (
    field: keyof Rectangle,
    value: number | string,
  ) => {
    const numValue = typeof value === "string" ? parseFloat(value) : value;
    if (isNaN(numValue)) return;

    const newCropArea = { ...cropArea, [field]: numValue };
    if (pdfBounds) {
      parameters.setCropArea(newCropArea, pdfBounds);
    }
  };

  // Reset to full PDF
  const handleReset = () => {
    if (pdfBounds) {
      parameters.resetToFullPDF(pdfBounds);
    }
  };

  if (!selectedStub || !pdfBounds) {
    return (
      <Center style={{ height: "200px" }}>
        <Text color="dimmed">
          {t("crop.noFileSelected", "Select a PDF file to begin cropping")}
        </Text>
      </Center>
    );
  }

  const isFullCrop = parameters.isFullPDFCrop(pdfBounds);
  const thumbnailStyle: CSSProperties = {
    width: pdfBounds.thumbnailWidth,
    height: pdfBounds.thumbnailHeight,
    position: "absolute",
    left: pdfBounds.offsetX,
    top: pdfBounds.offsetY,
  };

  return (
    <Stack gap="md" data-tour="crop-settings">
      <CropPageSelection
        value={parameters.parameters.pageNumbers}
        onChange={(value) => parameters.updateParameter("pageNumbers", value)}
        disabled={disabled}
      />

      {/* Auto-Crop Checkbox */}
      <Checkbox
        label={t("crop.autoCrop", "Auto-crop whitespace")}
        checked={parameters.parameters.autoCrop}
        onChange={(e) =>
          parameters.updateParameter("autoCrop", e.currentTarget.checked)
        }
        disabled={disabled}
      />

      {/* PDF Preview with Crop Selector - Only show when autoCrop is false */}
      {!parameters.parameters.autoCrop && (
        <Stack gap="xs">
          <Group justify="space-between" align="center">
            <Text size="sm" fw={500}>
              {t("crop.preview.title", "Crop Area Selection")}
            </Text>
            <ActionIcon
              variant="secondary"
              onClick={handleReset}
              disabled={disabled || isFullCrop}
              title={t("crop.reset", "Reset to full PDF")}
              aria-label={t("crop.reset", "Reset to full PDF")}
            >
              <Icon name="rotate-ccw" size={"1rem"} />
            </ActionIcon>
          </Group>

          {totalPages > 1 && (
            <Checkbox
              {...infoLabelProps(
                t("crop.overlayPages.label", "Overlay all pages"),
                t(
                  "crop.overlayPages.description",
                  "Draws the pages chosen in Pages to Crop on top of each other, so you can check that the crop area keeps what matters on every page. Up to {{max}} pages; longer documents are sampled evenly.",
                  { max: MAX_OVERLAY_PAGES },
                ),
              )}
              checked={overlayAllPages}
              onChange={(e) => setOverlayAllPages(e.currentTarget.checked)}
              disabled={disabled}
            />
          )}

          <Center>
            <Box
              style={{
                width: CONTAINER_SIZE,
                height: CONTAINER_SIZE,
                border: "1px solid var(--mantine-color-gray-3)",
                borderRadius: "8px",
                backgroundColor: "var(--mantine-color-gray-0)",
                overflow: "hidden",
                position: "relative",
              }}
            >
              <CropAreaSelector
                pdfBounds={pdfBounds}
                cropArea={cropArea}
                onCropAreaChange={handleCropAreaChange}
                disabled={disabled}
              >
                {showOverlay && readable ? (
                  <CropPageOverlay
                    file={readable.file}
                    password={readable.password}
                    pageNumbers={overlayPages}
                    pdfBounds={pdfBounds}
                    style={thumbnailStyle}
                  />
                ) : (
                  <DocumentThumbnail
                    file={selectedStub}
                    thumbnail={
                      decryptedThumbnail ?? selectedStub?.thumbnailUrl ?? null
                    }
                    style={thumbnailStyle}
                  />
                )}
              </CropAreaSelector>
            </Box>
          </Center>
        </Stack>
      )}

      {/* Manual Coordinate Input - Only show when autoCrop is false */}
      {!parameters.parameters.autoCrop && (
        <CropCoordinateInputs
          cropArea={cropArea}
          onCoordinateChange={handleCoordinateChange}
          disabled={disabled}
          pdfBounds={pdfBounds}
          showAutomationInfo={false}
        />
      )}
    </Stack>
  );
};

export default CropSettings;
