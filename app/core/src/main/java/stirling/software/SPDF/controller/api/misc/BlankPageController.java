package stirling.software.SPDF.controller.api.misc;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageTree;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.misc.RemoveBlankPagesRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ApplicationContextProvider;
import stirling.software.common.util.CloseableScope;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.LimitedPDFRenderer;
import stirling.software.common.util.PdfUtils;
import stirling.software.common.util.StreamingZipWriter;
import stirling.software.common.util.WebResponseUtils;

@MiscApi
@Slf4j
@RequiredArgsConstructor
public class BlankPageController {

    // Lowest resolution that classifies the same as 300-500 DPI. Below this a thin rule can
    // antialias away and a page with content is dropped as blank.
    private static final int BLANK_DETECTION_DPI = 150;

    private final CustomPDFDocumentFactory pdfDocumentFactory;

    public static boolean isBlankImage(
            BufferedImage image, int threshold, double whitePercent, int blurSize) {
        if (image == null) {
            log.info("Error: Image is null");
            return false;
        }

        // Convert to binary image based on the threshold
        int whitePixels = 0;
        int width = image.getWidth();
        int height = image.getHeight();
        int[] pixels = new int[width * height];

        image.getRGB(0, 0, width, height, pixels, 0, width);

        for (int pixel : pixels) {
            int blue = pixel & 0xFF;
            if (blue >= 255 - threshold) {
                whitePixels++;
            }
        }

        double whitePixelPercentage = (whitePixels / (double) (width * height)) * 100;
        log.info(
                String.format(
                        Locale.ROOT,
                        "Page has white pixel percent of %.2f%%",
                        whitePixelPercentage));

        return whitePixelPercentage >= whitePercent;
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/remove-blanks",
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.SIMO)
    @Operation(
            summary = "Remove blank pages from a PDF file",
            description =
                    "This endpoint removes blank pages from a given PDF file. Users can specify the"
                            + " threshold and white percentage to tune the detection of blank pages.")
    public ResponseEntity<Resource> removeBlankPages(
            @ModelAttribute RemoveBlankPagesRequest request)
            throws IOException, InterruptedException {
        MultipartFile inputFile = request.getFileInput();
        int threshold = request.getThreshold();
        float whitePercent = request.getWhitePercent();

        try (CloseableScope scope = new CloseableScope()) {
            PDDocument document = scope.own(pdfDocumentFactory.load(inputFile));
            PDPageTree pages = document.getDocumentCatalog().getPages();
            PDFTextStripper textStripper = new PDFTextStripper();

            List<PDPage> nonBlankPages = new ArrayList<>();
            List<PDPage> blankPages = new ArrayList<>();
            int pageIndex = 0;

            PDFRenderer pdfRenderer = new LimitedPDFRenderer(document);
            pdfRenderer.setSubsamplingAllowed(true);
            for (PDPage page : pages) {
                log.info("checking page {}", pageIndex);
                textStripper.setStartPage(pageIndex + 1);
                textStripper.setEndPage(pageIndex + 1);
                String pageText = textStripper.getText(document);
                boolean hasText = !pageText.trim().isEmpty();

                boolean blank = true;
                if (hasText) {
                    log.info("page {} has text, not blank", pageIndex);
                    blank = false;
                } else {
                    boolean hasImages = PdfUtils.hasImagesOnPage(page);
                    if (hasImages) {
                        log.info("page {} has image, running blank detection", pageIndex);
                        // Render image and save as temp file
                        BufferedImage image;

                        // maxDPI is a safety ceiling for user-supplied values, not a target
                        int renderDpi = BLANK_DETECTION_DPI;
                        ApplicationProperties properties =
                                ApplicationContextProvider.getBean(ApplicationProperties.class);
                        if (properties != null && properties.getSystem() != null) {
                            renderDpi = Math.min(renderDpi, properties.getSystem().getMaxDPI());
                        }
                        final int dpi = renderDpi;
                        final int currentPageIndex = pageIndex;

                        image =
                                ExceptionUtils.handleOomRendering(
                                        currentPageIndex + 1,
                                        dpi,
                                        () ->
                                                pdfRenderer.renderImageWithDPI(
                                                        currentPageIndex, dpi));
                        blank = isBlankImage(image, threshold, whitePercent, threshold);
                    }
                }

                if (blank) {
                    log.info("Skipping, Image was  blank for page #{}", pageIndex);
                    blankPages.add(page);
                } else {
                    log.info("page {} has image which is not blank", pageIndex);
                    nonBlankPages.add(page);
                }

                pageIndex++;
            }

            String filename =
                    GeneralUtils.removeExtension(
                            Filenames.toSimpleFileName(inputFile.getOriginalFilename()));

            log.info("Returning ZIP file: {}", filename + ".zip");
            return WebResponseUtils.streamingFileToWebResponse(
                    filename + ".zip",
                    MediaType.APPLICATION_OCTET_STREAM,
                    out -> {
                        try (StreamingZipWriter zipOut = new StreamingZipWriter(out)) {
                            if (!nonBlankPages.isEmpty()) {
                                writeZipEntry(zipOut, document, nonBlankPages, filename + ".pdf");
                            } else {
                                writeZipEntry(
                                        zipOut,
                                        document,
                                        blankPages,
                                        filename + "_allBlankPages.pdf");
                            }
                            if (!nonBlankPages.isEmpty() && !blankPages.isEmpty()) {
                                writeZipEntry(
                                        zipOut, document, blankPages, filename + "_blankPages.pdf");
                            }
                        }
                    },
                    scope.release());

        } catch (ExceptionUtils.OutOfMemoryDpiException e) {
            throw e;
        } catch (IOException e) {
            log.error("exception", e);
            return new ResponseEntity<>(HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    private void writeZipEntry(
            StreamingZipWriter zipOut, PDDocument source, List<PDPage> pages, String entryName)
            throws IOException {
        try (PDDocument document = pdfDocumentFactory.createNewDocumentBasedOnOldDocument(source)) {
            for (PDPage page : pages) {
                document.addPage(page);
            }
            zipOut.writeCompressedPdf(entryName, document);
        }
    }

    public void createZipEntry(
            ZipOutputStream zos, PDDocument source, List<PDPage> pages, String entryName)
            throws IOException {
        try (PDDocument document = pdfDocumentFactory.createNewDocumentBasedOnOldDocument(source)) {

            for (PDPage page : pages) {
                document.addPage(page);
            }

            ZipEntry zipEntry = new ZipEntry(entryName);
            zos.putNextEntry(zipEntry);
            document.save(zos);
            zos.closeEntry();
        }
    }
}
