package stirling.software.SPDF.controller.api;

import java.io.IOException;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.util.Matrix;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.validation.Valid;
import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.MultiFileResponse;
import stirling.software.SPDF.model.api.general.PosterPdfRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/general")
@Tag(
        name = "General",
        description =
                """
                Page-level PDF editing: split, merge, rotate, crop, rearrange, and scale pages.
                These endpoints handle most daily "I opened a PDF editor just to…" type tasks.

                Typical uses:
                • Split a large PDF into smaller files (by pages, chapters, or size)
                • Merge several PDFs into one report or pack
                • Rotate or reorder pages before sending or archiving
                • Turn a multi-page document into one long scrolling page
                """)
@Slf4j
@RequiredArgsConstructor
public class PosterPdfController {

    // Every output page stays in memory until the document is saved
    private static final int MAX_OUTPUT_PAGES = 100_000;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @POST
    @Path("/split-for-poster-print")
    @Consumes("multipart/form-data")
    @AutoJobPostMapping(resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @MultiFileResponse
    @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.SIMO)
    @Operation(
            summary = "Split large PDF pages into smaller printable chunks",
            description =
                    "This endpoint splits large or oddly-sized PDF pages into smaller chunks"
                            + " suitable for printing on standard paper sizes (e.g., A4, Letter). Divides each"
                            + " page into a grid of smaller pages using Apache PDFBox.")
    public ResponseEntity<Resource> posterPdf(@Valid @BeanParam PosterPdfRequest request)
            throws Exception {

        log.debug("Starting PDF poster split process with request: {}", request);
        MultipartFile file = request.getFileInput();

        String filename = GeneralUtils.generateFilename(file.getOriginalFilename(), "");
        log.debug("Base filename for output: {}", filename);

        TempFile zipTempFile = new TempFile(tempFileManager, ".zip");
        try {
            try (PDDocument sourceDocument = pdfDocumentFactory.load(file);
                    PDDocument outputDocument =
                            pdfDocumentFactory.createNewDocumentBasedOnOldDocument(sourceDocument);
                    TempFile pdfTempFile = new TempFile(tempFileManager, ".pdf")) {

                // Get target page size
                PDRectangle targetPageSize = getTargetPageSize(request.getPageSize());
                log.debug(
                        "Target page size: {} ({}x{})",
                        request.getPageSize(),
                        targetPageSize.getWidth(),
                        targetPageSize.getHeight());

                // Create LayerUtility for importing pages as forms
                LayerUtility layerUtility = new LayerUtility(outputDocument);

                int totalPages = sourceDocument.getNumberOfPages();
                int xFactor = request.getXFactor();
                int yFactor = request.getYFactor();
                boolean rightToLeft = request.isRightToLeft();

                if ((long) totalPages * xFactor * yFactor > MAX_OUTPUT_PAGES) {
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.invalidArgument",
                            "Invalid argument: {0}",
                            "the poster grid would produce more than "
                                    + MAX_OUTPUT_PAGES
                                    + " pages");
                }

                log.debug(
                        "Processing {} pages with grid {}x{}, RTL={}",
                        totalPages,
                        xFactor,
                        yFactor,
                        rightToLeft);

                // Process each page
                for (int pageIndex = 0; pageIndex < totalPages; pageIndex++) {
                    PDPage sourcePage = sourceDocument.getPage(pageIndex);

                    // Get both MediaBox and CropBox
                    PDRectangle mediaBox = sourcePage.getMediaBox();
                    PDRectangle cropBox = sourcePage.getCropBox();

                    // If no CropBox is set, use MediaBox
                    if (cropBox == null) {
                        cropBox = mediaBox;
                    }

                    // Save original boxes for restoration
                    PDRectangle originalMediaBox = sourcePage.getMediaBox();
                    PDRectangle originalCropBox = sourcePage.getCropBox();

                    // Normalize the page: set MediaBox to CropBox
                    // This ensures the form's coordinate space starts at (0, 0)
                    // instead of having an offset from the original MediaBox
                    sourcePage.setMediaBox(cropBox);
                    sourcePage.setCropBox(cropBox);

                    // Handle page rotation
                    int rotation = sourcePage.getRotation();
                    float sourceWidth = cropBox.getWidth();
                    float sourceHeight = cropBox.getHeight();

                    // Swap dimensions if rotated 90 or 270 degrees
                    if (rotation == 90 || rotation == 270) {
                        float temp = sourceWidth;
                        sourceWidth = sourceHeight;
                        sourceHeight = temp;
                    }

                    log.debug(
                            "Page {}: Normalized to CropBox dimensions {}x{}, rotation {}",
                            pageIndex,
                            sourceWidth,
                            sourceHeight,
                            rotation);

                    // Import source page as form (now with normalized coordinate space)
                    PDFormXObject form = layerUtility.importPageAsForm(sourceDocument, pageIndex);

                    // Restore original boxes
                    sourcePage.setMediaBox(originalMediaBox);
                    sourcePage.setCropBox(originalCropBox);

                    // Calculate cell dimensions in source page coordinates
                    float cellWidth = sourceWidth / xFactor;
                    float cellHeight = sourceHeight / yFactor;

                    // Create grid cells (rows × columns)
                    for (int row = 0; row < yFactor; row++) {
                        for (int col = 0; col < xFactor; col++) {
                            // Apply RTL ordering for columns if enabled
                            int actualCol = rightToLeft ? (xFactor - 1 - col) : col;

                            // Calculate crop rectangle in source coordinates
                            // PDF coordinates start at bottom-left
                            float cropX = actualCol * cellWidth;
                            // For Y: invert so row 0 shows TOP (following
                            // SplitPdfBySectionsController
                            // pattern)
                            float cropY = (yFactor - 1 - row) * cellHeight;

                            // Create new output page with target size
                            PDPage outputPage = new PDPage(targetPageSize);
                            outputDocument.addPage(outputPage);

                            try (PDPageContentStream contentStream =
                                    new PDPageContentStream(
                                            outputDocument,
                                            outputPage,
                                            PDPageContentStream.AppendMode.APPEND,
                                            true,
                                            true)) {

                                // Calculate uniform scale to fit cell into target page
                                // Scale UP if cell is smaller than target, scale DOWN if larger
                                float scaleX = targetPageSize.getWidth() / cellWidth;
                                float scaleY = targetPageSize.getHeight() / cellHeight;
                                float scale = Math.min(scaleX, scaleY);

                                // Center the scaled content on the target page
                                float scaledCellWidth = cellWidth * scale;
                                float scaledCellHeight = cellHeight * scale;
                                float offsetX = (targetPageSize.getWidth() - scaledCellWidth) / 2;
                                float offsetY = (targetPageSize.getHeight() - scaledCellHeight) / 2;

                                // Apply transformations
                                contentStream.saveGraphicsState();

                                // Translate to center position
                                contentStream.transform(
                                        Matrix.getTranslateInstance(offsetX, offsetY));

                                // Scale uniformly
                                contentStream.transform(Matrix.getScaleInstance(scale, scale));

                                // Translate to show only the desired grid cell
                                // IMPORTANT: The PDFormXObject's BBox already matches the CropBox
                                // (including its offset), so we only need to translate by
                                // cropX/cropY
                                // relative to the CropBox origin, NOT the MediaBox origin
                                contentStream.transform(
                                        Matrix.getTranslateInstance(-cropX, -cropY));

                                // Draw the form
                                contentStream.drawForm(form);

                                contentStream.restoreGraphicsState();
                            }

                            log.trace(
                                    "Created output page for grid cell [{},{}] of page {}: cropX={}, cropY={}, translate=({}, {})",
                                    row,
                                    actualCol,
                                    pageIndex,
                                    cropX,
                                    cropY,
                                    -cropX,
                                    -cropY);
                        }
                    }
                }

                // Save output PDF to intermediate TempFile
                outputDocument.save(pdfTempFile.getFile());
                log.debug("Generated output PDF with {} pages", outputDocument.getNumberOfPages());

                // Create ZIP from the PDF TempFile, streaming directly to zip TempFile
                try (ZipOutputStream zipOut =
                        new ZipOutputStream(Files.newOutputStream(zipTempFile.getPath()))) {
                    zipOut.putNextEntry(new ZipEntry(filename + ".pdf"));
                    Files.copy(pdfTempFile.getPath(), zipOut);
                    zipOut.closeEntry();
                }
                // pdfTempFile auto-closed and deleted here (end of inner try-with-resources)
            }

            log.debug("Successfully created ZIP");
            return WebResponseUtils.zipFileToWebResponse(zipTempFile, filename + ".zip");

        } catch (IOException e) {
            ExceptionUtils.logException("PDF poster split process", e);
            zipTempFile.close();
            throw e;
        } catch (Exception e) {
            zipTempFile.close();
            throw e;
        }
    }

    /**
     * Maps page size string to PDRectangle.
     *
     * @param pageSize the page size name (e.g., "A4", "Letter")
     * @return the corresponding PDRectangle
     * @throws IllegalArgumentException if page size is not supported
     */
    private PDRectangle getTargetPageSize(String pageSize) {
        Map<String, PDRectangle> sizeMap = new HashMap<>();
        sizeMap.put("A4", PDRectangle.A4);
        sizeMap.put("Letter", PDRectangle.LETTER);
        sizeMap.put("A3", PDRectangle.A3);
        sizeMap.put("A5", PDRectangle.A5);
        sizeMap.put("Legal", PDRectangle.LEGAL);
        sizeMap.put("Tabloid", new PDRectangle(792, 1224)); // 11x17 inches

        PDRectangle size = sizeMap.get(pageSize);
        if (size == null) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidPageSize",
                    "Invalid page size: {0}",
                    pageSize,
                    String.join(", ", sizeMap.keySet()));
        }
        return size;
    }
}
