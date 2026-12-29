package stirling.software.SPDF.controller.api.misc;

import java.awt.image.BufferedImage;
import java.io.IOException;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.misc.FlattenRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ApplicationContextProvider;
import stirling.software.common.util.CloseableScope;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.LimitedPDFRenderer;
import stirling.software.common.util.WebResponseUtils;

@MiscApi
@Slf4j
@RequiredArgsConstructor
public class FlattenController {

    // Default when the caller sends no renderDpi; an explicit request still wins up to maxDPI
    private static final int FLATTEN_RENDER_DPI = 300;

    private final CustomPDFDocumentFactory pdfDocumentFactory;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/flatten",
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Flatten a PDF to images, or flatten only its form fields",
            description =
                    "By default every page becomes an image, so text can no longer be"
                            + " selected. flattenOnlyForms=true only merges form fields into the"
                            + " page.")
    public ResponseEntity<Resource> flatten(@ModelAttribute FlattenRequest request)
            throws Exception {
        MultipartFile file = request.getFileInput();

        try (CloseableScope scope = new CloseableScope()) {
            PDDocument document = scope.own(pdfDocumentFactory.load(file));
            Boolean flattenOnlyForms = request.getFlattenOnlyForms();

            if (Boolean.TRUE.equals(flattenOnlyForms)) {
                PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
                if (acroForm != null) {
                    acroForm.flatten();
                }
                String filename = Filenames.toSimpleFileName(file.getOriginalFilename());
                return scope.transfer(
                        WebResponseUtils.streamingPdfToWebResponse(document, filename));
            } else {
                // flatten whole page aka convert each page to image and re-add it (making text
                // unselectable)
                PDFRenderer pdfRenderer = new LimitedPDFRenderer(document);
                pdfRenderer.setSubsamplingAllowed(
                        true); // Enable subsampling to reduce memory usage

                try (CloseableScope outScope = new CloseableScope()) {
                    PDDocument newDocument =
                            outScope.own(
                                    pdfDocumentFactory.createNewDocumentBasedOnOldDocument(
                                            document));
                    ApplicationProperties properties =
                            ApplicationContextProvider.getBean(ApplicationProperties.class);
                    Integer configuredMaxDpi = null;
                    if (properties != null && properties.getSystem() != null) {
                        configuredMaxDpi = properties.getSystem().getMaxDPI();
                    }

                    int maxDpi =
                            (configuredMaxDpi != null && configuredMaxDpi > 0)
                                    ? configuredMaxDpi
                                    : FLATTEN_RENDER_DPI;

                    Integer requestedDpi = request.getRenderDpi();
                    // maxDpi is a ceiling; without an explicit request use the print-quality target
                    int renderDpiTemp = Math.min(FLATTEN_RENDER_DPI, maxDpi);
                    if (requestedDpi != null) {
                        renderDpiTemp = Math.min(requestedDpi, maxDpi);
                        renderDpiTemp = Math.max(renderDpiTemp, 72);
                    }
                    final int renderDpi = renderDpiTemp;

                    int numPages = document.getNumberOfPages();
                    for (int i = 0; i < numPages; i++) {
                        final int pageIndex = i;
                        BufferedImage image = null;
                        try {
                            // Wrap entire rendering operation to catch OutOfMemoryError from any
                            // depth
                            image =
                                    ExceptionUtils.handleOomRendering(
                                            pageIndex + 1,
                                            renderDpi,
                                            () ->
                                                    pdfRenderer.renderImageWithDPI(
                                                            pageIndex, renderDpi, ImageType.RGB));

                            PDPage sourcePage = document.getPage(i);
                            PDRectangle cropBox = sourcePage.getCropBox();
                            boolean quarterTurn = sourcePage.getRotation() % 180 != 0;
                            float pageWidth =
                                    quarterTurn ? cropBox.getHeight() : cropBox.getWidth();
                            float pageHeight =
                                    quarterTurn ? cropBox.getWidth() : cropBox.getHeight();
                            // PDFRenderer already applies crop and rotation to the image.
                            PDPage page = new PDPage(new PDRectangle(pageWidth, pageHeight));
                            newDocument.addPage(page);
                            // resetContext=true: Ensure clean graphics state when overwriting.
                            try (PDPageContentStream contentStream =
                                    new PDPageContentStream(
                                            newDocument,
                                            page,
                                            PDPageContentStream.AppendMode.OVERWRITE,
                                            true,
                                            true)) {
                                PDImageXObject pdImage =
                                        JPEGFactory.createFromImage(newDocument, image);
                                contentStream.drawImage(pdImage, 0, 0, pageWidth, pageHeight);
                            }
                        } catch (ExceptionUtils.OutOfMemoryDpiException e) {
                            // Re-throw OutOfMemoryDpiException to be handled by
                            // GlobalExceptionHandler
                            throw e;
                        } catch (IOException e) {
                            log.error("IOException during page processing: ", e);
                            // Continue processing other pages
                        } catch (OutOfMemoryError e) {
                            // Catch any OutOfMemoryError that escaped the inner try block
                            throw ExceptionUtils.createOutOfMemoryDpiException(i + 1, renderDpi, e);
                        } finally {
                            // Help GC by clearing the image reference
                            image = null;
                        }
                    }
                    String filename = Filenames.toSimpleFileName(file.getOriginalFilename());
                    return outScope.transfer(
                            WebResponseUtils.streamingPdfToWebResponse(newDocument, filename));
                }
            }
        }
    }
}
