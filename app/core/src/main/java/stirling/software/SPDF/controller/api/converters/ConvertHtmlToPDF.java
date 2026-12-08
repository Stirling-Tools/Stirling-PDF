package stirling.software.SPDF.controller.api.converters;

import java.nio.file.Files;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.service.OfficeToPdfService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.api.converters.HTMLToPdfRequest;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.*;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/convert")
@Tag(
        name = "Convert",
        description =
                """
                Convert PDFs to and from other formats (Word, images, HTML, Markdown, PDF/A, CBZ/CBR, EML, etc.).

                Typical uses:
                • Turn PDFs into Word or text for editing
                • Convert office files, images, HTML, or email (EML) into PDFs
                • Create PDF/A for long-term archiving
                • Export PDFs as images, HTML, CSV, or Markdown for search, analysis, or reuse
                """)
@RequiredArgsConstructor
public class ConvertHtmlToPDF {

    private final CustomPDFDocumentFactory pdfDocumentFactory;

    private final TempFileManager tempFileManager;
    private final OfficeToPdfService officeToPdfService;

    @POST
    @Path("/html/pdf")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    // A ZIP of HTML plus its CSS is a first-class input here, and is what convert/pdf/html emits.
    @ToolIO(
            accepts = {ToolFormat.HTML, ToolFormat.ZIP},
            inputExtensions = {"html", "zip"},
            produces = ToolFormat.PDF)
    @Operation(
            summary = "Convert an HTML or ZIP (containing HTML and CSS) to PDF",
            description =
                    "This endpoint takes an HTML or ZIP file input and converts it to a PDF format.")
    public ResponseEntity<Resource> HtmlToPdf(@BeanParam HTMLToPdfRequest request)
            throws Exception {
        MultipartFile fileInput = request.getFileInput();

        if (fileInput == null) {
            throw ExceptionUtils.createHtmlFileRequiredException();
        }

        String originalFilename = Filenames.toSimpleFileName(fileInput.getOriginalFilename());
        if (originalFilename == null
                || (!originalFilename.endsWith(".html") && !originalFilename.endsWith(".zip"))) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.fileFormatRequired", "File must be in {0} format", ".html or .zip");
        }

        byte[] pdfBytes =
                officeToPdfService.convertHtml(
                        fileInput.getBytes(), originalFilename.endsWith(".zip"), request.getZoom());

        pdfBytes = pdfDocumentFactory.createNewBytesBasedOnOldDocument(pdfBytes);

        String outputFilename = GeneralUtils.generateFilename(originalFilename, ".pdf");

        TempFile tempOut = tempFileManager.createManagedTempFile(".pdf");
        try {
            Files.write(tempOut.getPath(), pdfBytes);
        } catch (Exception e) {
            tempOut.close();
            throw e;
        }
        return WebResponseUtils.pdfFileToWebResponse(tempOut, outputFilename);
    }
}
