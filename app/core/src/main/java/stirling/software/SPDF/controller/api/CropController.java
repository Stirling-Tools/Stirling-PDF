package stirling.software.SPDF.controller.api;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.List;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDPageContentStream.AppendMode;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.util.Matrix;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.model.api.general.CropPdfForm;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.LimitedPDFRenderer;
import stirling.software.common.util.ProcessExecutor;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@GeneralApi
@RequiredArgsConstructor
@Slf4j
public class CropController {

    private static final int DEFAULT_RENDER_DPI = 150;
    private static final int WHITE_THRESHOLD = 250;
    private static final String TEMP_INPUT_PREFIX = "crop_input";
    private static final String TEMP_OUTPUT_PREFIX = "crop_output";
    private static final String PDF_EXTENSION = ".pdf";

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    private static int[] detectContentBounds(BufferedImage image) {
        int width = image.getWidth();
        int height = image.getHeight();

        // Early exit if image is too small
        if (width < 1 || height < 1) {
            return new int[] {0, 0, width - 1, height - 1};
        }

        // Sample every nth pixel for large images to reduce processing time
        int step = (width > 2000 || height > 2000) ? 2 : 1;

        int top = 0;
        boolean found = false;
        for (int y = 0; y < height && !found; y += step) {
            for (int x = 0; x < width; x += step) {
                if (!isWhite(image.getRGB(x, y), WHITE_THRESHOLD)) {
                    top = y;
                    found = true;
                    break;
                }
            }
        }

        int bottom = height - 1;
        found = false;
        for (int y = height - 1; y >= 0 && !found; y -= step) {
            for (int x = 0; x < width; x += step) {
                if (!isWhite(image.getRGB(x, y), WHITE_THRESHOLD)) {
                    bottom = y;
                    found = true;
                    break;
                }
            }
        }

        int left = 0;
        found = false;
        for (int x = 0; x < width && !found; x += step) {
            for (int y = top; y <= bottom; y += step) {
                if (!isWhite(image.getRGB(x, y), WHITE_THRESHOLD)) {
                    left = x;
                    found = true;
                    break;
                }
            }
        }

        int right = width - 1;
        found = false;
        for (int x = width - 1; x >= 0 && !found; x -= step) {
            for (int y = top; y <= bottom; y += step) {
                if (!isWhite(image.getRGB(x, y), WHITE_THRESHOLD)) {
                    right = x;
                    found = true;
                    break;
                }
            }
        }

        // Return bounds in format: [left, bottom, right, top]
        // Note: Image coordinates are top-down, PDF coordinates are bottom-up
        return new int[] {left, height - bottom - 1, right, height - top - 1};
    }

    private static boolean isWhite(int rgb, int threshold) {
        int r = (rgb >> 16) & 0xFF;
        int g = (rgb >> 8) & 0xFF;
        int b = rgb & 0xFF;
        return r >= threshold && g >= threshold && b >= threshold;
    }

    private final EndpointConfiguration endpointConfiguration;

    private boolean isGhostscriptEnabled() {
        return endpointConfiguration.isGroupEnabled("Ghostscript");
    }

    /** A zero or negative crop box would blank every page while reporting success. */
    private static void requirePositiveSize(CropPdfForm request) {
        Float width = request.getWidth();
        Float height = request.getHeight();
        if (width == null || height == null) {
            return; // Reported by the existing "coordinates are required" check.
        }
        if (width <= 0 || height <= 0) {
            throw new IllegalArgumentException(
                    "Invalid crop size: width and height must be greater than 0 (got width="
                            + width
                            + ", height="
                            + height
                            + ").");
        }
    }

    private static BitSet pageSelection(CropPdfForm request, PDDocument document) {
        BitSet selected = new BitSet(document.getNumberOfPages());
        request.getPageNumbersList(document, false).forEach(selected::set);
        String pageNumbers = request.getPageNumbers();
        if (selected.isEmpty()
                && pageNumbers != null
                && !pageNumbers.isBlank()
                && !"all".equalsIgnoreCase(pageNumbers.trim())) {
            throw new IllegalArgumentException(
                    "pageNumbers '" + pageNumbers + "' does not select any page");
        }
        return selected;
    }

    @AutoJobPostMapping(
            value = "/crop",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Crops a PDF document",
            description =
                    "This operation takes an input PDF file and crops it according to the given"
                            + " coordinates.")
    public ResponseEntity<Resource> cropPdf(@ModelAttribute CropPdfForm request)
            throws IOException {
        if (request.isAutoCrop()) {
            return cropWithAutomaticDetection(request);
        }
        requirePositiveSize(request);

        if (request.getX() == null
                || request.getY() == null
                || request.getWidth() == null
                || request.getHeight() == null) {
            throw new IllegalArgumentException(
                    "Crop coordinates (x, y, width, height) are required when auto-crop is not enabled");
        }

        if (request.isRemoveDataOutsideCrop() && isGhostscriptEnabled()) {
            return cropWithGhostscript(request);
        } else {
            return cropWithPDFBox(request);
        }
    }

    private ResponseEntity<Resource> cropWithAutomaticDetection(@ModelAttribute CropPdfForm request)
            throws IOException {
        try (PDDocument sourceDocument = pdfDocumentFactory.load(request)) {

            try (PDDocument newDocument =
                    pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument)) {
                PDFRenderer renderer = new LimitedPDFRenderer(sourceDocument);
                renderer.setSubsamplingAllowed(true); // Enable subsampling to reduce memory usage
                LayerUtility layerUtility = new LayerUtility(newDocument);
                BitSet pagesToCrop = pageSelection(request, sourceDocument);

                for (int i = 0; i < sourceDocument.getNumberOfPages(); i++) {
                    if (!pagesToCrop.get(i)) {
                        PDPage imported = newDocument.importPage(sourceDocument.getPage(i));
                        imported.setResources(sourceDocument.getPage(i).getResources());
                        continue;
                    }

                    PDPage sourcePage = sourceDocument.getPage(i);
                    PDRectangle visibleBox = effectiveCropBox(sourcePage);
                    int rotation = normalizeRotation(sourcePage.getRotation());
                    float visualWidth = visualWidth(visibleBox, rotation);
                    float visualHeight = visualHeight(visibleBox, rotation);

                    BufferedImage image = renderer.renderImageWithDPI(i, DEFAULT_RENDER_DPI);
                    int[] bounds = detectContentBounds(image);

                    float scaleX = visualWidth / image.getWidth();
                    float scaleY = visualHeight / image.getHeight();

                    CropBounds cropBounds = CropBounds.fromPixels(bounds, scaleX, scaleY);

                    cropPageInVisualSpace(
                            sourceDocument,
                            i,
                            newDocument,
                            layerUtility,
                            cropBounds.x,
                            cropBounds.y,
                            cropBounds.width,
                            cropBounds.height);
                }

                return WebResponseUtils.pdfDocToWebResponse(
                        newDocument,
                        GeneralUtils.generateFilename(
                                request.getFileInput().getOriginalFilename(), ".pdf"),
                        tempFileManager);
            }
        }
    }

    private ResponseEntity<Resource> cropWithPDFBox(@ModelAttribute CropPdfForm request)
            throws IOException {
        try (PDDocument sourceDocument = pdfDocumentFactory.load(request)) {

            try (PDDocument newDocument =
                    pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument)) {
                int totalPages = sourceDocument.getNumberOfPages();
                LayerUtility layerUtility = new LayerUtility(newDocument);
                BitSet pagesToCrop = pageSelection(request, sourceDocument);

                for (int i = 0; i < totalPages; i++) {
                    if (!pagesToCrop.get(i)) {
                        PDPage imported = newDocument.importPage(sourceDocument.getPage(i));
                        imported.setResources(sourceDocument.getPage(i).getResources());
                        continue;
                    }

                    cropPageInVisualSpace(
                            sourceDocument,
                            i,
                            newDocument,
                            layerUtility,
                            request.getX(),
                            request.getY(),
                            request.getWidth(),
                            request.getHeight());
                }

                return WebResponseUtils.pdfDocToWebResponse(
                        newDocument,
                        GeneralUtils.generateFilename(
                                request.getFileInput().getOriginalFilename(), ".pdf"),
                        tempFileManager);
            }
        }
    }

    private ResponseEntity<Resource> cropWithGhostscript(@ModelAttribute CropPdfForm request)
            throws IOException {
        try (PDDocument sourceDocument = pdfDocumentFactory.load(request)) {
            BitSet pagesToCrop = pageSelection(request, sourceDocument);
            int totalPages = sourceDocument.getNumberOfPages();
            for (int i = 0; i < totalPages; i++) {
                if (!pagesToCrop.get(i)) {
                    continue;
                }
                PDPage page = sourceDocument.getPage(i);
                PDRectangle visibleBox = effectiveCropBox(page);
                int rotation = normalizeRotation(page.getRotation());
                page.setCropBox(
                        toUserSpace(
                                visibleBox,
                                rotation,
                                request.getX(),
                                request.getY(),
                                request.getWidth(),
                                request.getHeight()));
            }

            MultipartFile fileInput = request.getFileInput();
            String sourceName =
                    fileInput != null ? fileInput.getOriginalFilename() : request.getFileId();
            String outputFilename = GeneralUtils.generateFilename(sourceName, ".pdf");

            List<Integer> selected = new ArrayList<>();
            for (int i = 0; i < totalPages; i++) {
                if (pagesToCrop.get(i)) {
                    selected.add(i);
                }
            }

            // Ghostscript only ever sees the selected pages: unselected pages
            // merge back pristine, so a document-wide re-distill can never
            // alter their geometry or content.
            TempFile croppedFile = null;
            PDDocument croppedDocument = null;
            try {
                if (!selected.isEmpty()) {
                    try (PDDocument selectedDocument = new PDDocument()) {
                        for (int pageIndex : selected) {
                            selectedDocument.importPage(sourceDocument.getPage(pageIndex));
                        }
                        croppedFile = runGhostscriptDocument(selectedDocument);
                    }
                    croppedDocument = org.apache.pdfbox.Loader.loadPDF(croppedFile.getFile());
                    if (croppedDocument.getNumberOfPages() != selected.size()) {
                        throw new IOException(
                                "Ghostscript returned "
                                        + croppedDocument.getNumberOfPages()
                                        + " pages for "
                                        + selected.size()
                                        + " selected pages");
                    }
                }

                try (PDDocument mergedDocument =
                        pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument)) {
                    int ghostscriptIndex = 0;
                    for (int i = 0; i < totalPages; i++) {
                        if (pagesToCrop.get(i)) {
                            mergedDocument.importPage(croppedDocument.getPage(ghostscriptIndex++));
                        } else {
                            PDPage imported = mergedDocument.importPage(sourceDocument.getPage(i));
                            imported.setResources(sourceDocument.getPage(i).getResources());
                        }
                    }
                    return WebResponseUtils.pdfDocToWebResponse(
                            mergedDocument, outputFilename, tempFileManager);
                } finally {
                    if (croppedDocument != null) {
                        croppedDocument.close();
                    }
                }
            } finally {
                if (croppedFile != null) {
                    croppedFile.close();
                }
            }
        }
    }

    /**
     * Saves the given document and runs Ghostscript over it with the per-page crop boxes applied.
     * The caller owns the returned file.
     */
    private TempFile runGhostscriptDocument(PDDocument document) throws IOException {
        TempFile tempInputFile = tempFileManager.createManagedTempFile(PDF_EXTENSION);
        TempFile tempOutputFile = tempFileManager.createManagedTempFile(PDF_EXTENSION);
        try {
            document.save(tempInputFile.getFile());

            ProcessExecutor processExecutor =
                    ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT);
            List<String> command =
                    List.of(
                            "gs",
                            "-sDEVICE=pdfwrite",
                            "-dUseCropBox",
                            "-o",
                            tempOutputFile.getAbsolutePath(),
                            tempInputFile.getAbsolutePath());
            try {
                processExecutor.runCommandWithOutputHandling(command);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw ExceptionUtils.createProcessingInterruptedException("Ghostscript", e);
            }

            TempFile out = tempOutputFile;
            tempOutputFile = null; // ownership transferred to the caller
            return out;
        } finally {
            tempInputFile.close();
            if (tempOutputFile != null) {
                tempOutputFile.close();
            }
        }
    }

    /**
     * Imports {@code sourceDocument}'s page into {@code targetDocument} in visual upright
     * coordinates (origin at bottom-left of the page's visible CropBox after {@code /Rotate}), then
     * clips and translates the requested crop box to {@code (0, 0, cropWidth, cropHeight)}.
     */
    private static void cropPageInVisualSpace(
            PDDocument sourceDocument,
            int pageIndex,
            PDDocument targetDocument,
            LayerUtility layerUtility,
            float cropX,
            float cropY,
            float cropWidth,
            float cropHeight)
            throws IOException {
        PDPage sourcePage = sourceDocument.getPage(pageIndex);
        PDRectangle visibleBox = effectiveCropBox(sourcePage);
        int rotation = normalizeRotation(sourcePage.getRotation());

        // PDFBox LayerUtility.importPageAsForm non-uniformly scales 90/270 rotated pages into the
        // unrotated box and offsets by (mediaBox - cropBox). Import with MediaBox == CropBox and
        // rotation 0 so the form spans [0, visibleWidth] x [0, visibleHeight] undistorted.
        PDRectangle originalMediaBox = sourcePage.getMediaBox();
        boolean hasExplicitCropBox = sourcePage.getCOSObject().containsKey(COSName.CROP_BOX);
        PDRectangle originalCropBox = hasExplicitCropBox ? sourcePage.getCropBox() : null;
        int originalRotation = sourcePage.getRotation();

        PDFormXObject formXObject;
        try {
            sourcePage.setMediaBox(visibleBox);
            sourcePage.setCropBox(visibleBox);
            sourcePage.setRotation(0);
            formXObject = layerUtility.importPageAsForm(sourceDocument, pageIndex);
        } finally {
            sourcePage.setMediaBox(originalMediaBox);
            sourcePage.setCropBox(originalCropBox);
            sourcePage.setRotation(originalRotation);
        }

        PDPage newPage = new PDPage(new PDRectangle(0, 0, cropWidth, cropHeight));
        targetDocument.addPage(newPage);

        float unrotatedWidth = visibleBox.getWidth();
        float unrotatedHeight = visibleBox.getHeight();

        try (PDPageContentStream contentStream =
                new PDPageContentStream(
                        targetDocument, newPage, AppendMode.OVERWRITE, true, true)) {
            contentStream.saveGraphicsState();
            contentStream.addRect(0, 0, cropWidth, cropHeight);
            contentStream.clip();
            contentStream.transform(Matrix.getTranslateInstance(-cropX, -cropY));
            applyVisualRotation(contentStream, rotation, unrotatedWidth, unrotatedHeight);
            contentStream.drawForm(formXObject);
            contentStream.restoreGraphicsState();
        }
    }

    private static void applyVisualRotation(
            PDPageContentStream contentStream,
            int rotation,
            float unrotatedWidth,
            float unrotatedHeight)
            throws IOException {
        switch (rotation) {
            case 90 -> {
                contentStream.transform(Matrix.getTranslateInstance(0, unrotatedWidth));
                contentStream.transform(Matrix.getRotateInstance(-Math.PI / 2, 0, 0));
            }
            case 180 -> {
                contentStream.transform(
                        Matrix.getTranslateInstance(unrotatedWidth, unrotatedHeight));
                contentStream.transform(Matrix.getRotateInstance(Math.PI, 0, 0));
            }
            case 270 -> {
                contentStream.transform(Matrix.getTranslateInstance(unrotatedHeight, 0));
                contentStream.transform(Matrix.getRotateInstance(Math.PI / 2, 0, 0));
            }
            default -> {
                // 0 degrees requires no rotation transform.
            }
        }
    }

    static int normalizeRotation(int rotation) {
        return Math.floorMod(rotation, 360);
    }

    static PDRectangle effectiveCropBox(PDPage page) {
        PDRectangle mediaBox = page.getMediaBox();
        PDRectangle cropBox = page.getCropBox();
        if (cropBox == null) {
            return normalizeRectangle(mediaBox);
        }
        if (mediaBox == null) {
            return normalizeRectangle(cropBox);
        }
        PDRectangle normMedia = normalizeRectangle(mediaBox);
        PDRectangle normCrop = normalizeRectangle(cropBox);
        float left = Math.max(normMedia.getLowerLeftX(), normCrop.getLowerLeftX());
        float bottom = Math.max(normMedia.getLowerLeftY(), normCrop.getLowerLeftY());
        float right = Math.min(normMedia.getUpperRightX(), normCrop.getUpperRightX());
        float top = Math.min(normMedia.getUpperRightY(), normCrop.getUpperRightY());
        if (right <= left || top <= bottom) {
            return normMedia;
        }
        return new PDRectangle(left, bottom, right - left, top - bottom);
    }

    private static PDRectangle normalizeRectangle(PDRectangle rect) {
        float left = Math.min(rect.getLowerLeftX(), rect.getUpperRightX());
        float bottom = Math.min(rect.getLowerLeftY(), rect.getUpperRightY());
        float right = Math.max(rect.getLowerLeftX(), rect.getUpperRightX());
        float top = Math.max(rect.getLowerLeftY(), rect.getUpperRightY());
        return new PDRectangle(left, bottom, right - left, top - bottom);
    }

    private static float visualWidth(PDRectangle visibleBox, int rotation) {
        return (rotation == 90 || rotation == 270) ? visibleBox.getHeight() : visibleBox.getWidth();
    }

    private static float visualHeight(PDRectangle visibleBox, int rotation) {
        return (rotation == 90 || rotation == 270) ? visibleBox.getWidth() : visibleBox.getHeight();
    }

    /**
     * Maps a crop rectangle in displayed visual space (after {@code /Rotate} and {@code /CropBox},
     * origin at the visible bottom-left corner) back into the page's unrotated PDF user space.
     */
    static PDRectangle toUserSpace(
            PDRectangle visibleBox, int rotation, float x, float y, float width, float height) {
        float left = visibleBox.getLowerLeftX();
        float bottom = visibleBox.getLowerLeftY();
        float right = visibleBox.getUpperRightX();
        float top = visibleBox.getUpperRightY();
        return switch (rotation) {
            case 90 -> new PDRectangle(right - y - height, bottom + x, height, width);
            case 180 -> new PDRectangle(right - x - width, top - y - height, width, height);
            case 270 -> new PDRectangle(left + y, top - x - width, height, width);
            default -> new PDRectangle(left + x, bottom + y, width, height);
        };
    }

    private record CropBounds(float x, float y, float width, float height) {

        static CropBounds fromPixels(int[] pixelBounds, float scaleX, float scaleY) {
            if (pixelBounds.length != 4) {
                throw new IllegalArgumentException(
                        "pixelBounds array must contain exactly 4 elements: [x1, y1, x2, y2]");
            }
            float x = pixelBounds[0] * scaleX;
            float y = pixelBounds[1] * scaleY;
            float width = (pixelBounds[2] - pixelBounds[0]) * scaleX;
            float height = (pixelBounds[3] - pixelBounds[1]) * scaleY;
            return new CropBounds(x, y, width, height);
        }
    }
}
