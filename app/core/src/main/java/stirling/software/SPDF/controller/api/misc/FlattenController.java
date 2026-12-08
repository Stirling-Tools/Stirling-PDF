package stirling.software.SPDF.controller.api.misc;

import java.awt.image.BufferedImage;
import java.io.IOException;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.misc.FlattenRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ApplicationContextProvider;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.LimitedPDFRenderer;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/misc")
@Tag(
        name = "Misc",
        description =
                """
                Tools that don't fit neatly elsewhere: OCR, compress, repair, flatten, extract images, update metadata, add stamps/page numbers/images, and more.
                These endpoints help fix problem PDFs and prepare them for sharing, storage, or further processing.

                Typical uses:
                • Repair a damaged PDF or remove blank pages
                • Run OCR on scanned PDFs so they become searchable
                • Compress large PDFs for email or web download
                • Extract embedded images or scans
                • Add page numbers, stamps, or overlay an image (e.g. logo, seal)
                • Update PDF metadata (title, author, etc.)
                """)
@Slf4j
@RequiredArgsConstructor
public class FlattenController {

    // Default when the caller sends no renderDpi; an explicit request still wins up to maxDPI
    private static final int FLATTEN_RENDER_DPI = 300;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @POST
    @Path("/flatten")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Flatten a PDF to images, or flatten only its form fields",
            description =
                    "By default every page becomes an image, so text can no longer be"
                            + " selected. flattenOnlyForms=true only merges form fields into the"
                            + " page.")
    public ResponseEntity<Resource> flatten(@BeanParam FlattenRequest request) throws Exception {
        MultipartFile file = request.getFileInput();

        try (PDDocument document = pdfDocumentFactory.load(file)) {
            Boolean flattenOnlyForms = request.getFlattenOnlyForms();

            if (Boolean.TRUE.equals(flattenOnlyForms)) {
                PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
                if (acroForm != null) {
                    acroForm.flatten();
                }
                return WebResponseUtils.pdfDocToWebResponse(
                        document,
                        Filenames.toSimpleFileName(file.getOriginalFilename()),
                        tempFileManager);
            } else {
                // flatten whole page aka convert each page to image and re-add it (making text
                // unselectable)
                PDFRenderer pdfRenderer = new LimitedPDFRenderer(document);
                pdfRenderer.setSubsamplingAllowed(
                        true); // Enable subsampling to reduce memory usage

                try (PDDocument newDocument =
                        pdfDocumentFactory.createNewDocumentBasedOnOldDocument(document)) {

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

                            PDPage page = new PDPage();
                            page.setMediaBox(document.getPage(i).getMediaBox());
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
                                float pageWidth = page.getMediaBox().getWidth();
                                float pageHeight = page.getMediaBox().getHeight();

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
                    return WebResponseUtils.pdfDocToWebResponse(
                            newDocument,
                            Filenames.toSimpleFileName(file.getOriginalFilename()),
                            tempFileManager);
                }
            }
        }
    }
}
