package stirling.software.SPDF.controller.api.converters;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Locale;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jetbrains.annotations.NotNull;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.service.OfficeToPdfService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.model.api.converters.EmlToPdfRequest;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.CustomHtmlSanitizer;
import stirling.software.common.util.EmlToPdf;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.HtmlUtils;
import stirling.software.common.web.HttpStatus;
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
@Slf4j
@RequiredArgsConstructor
public class ConvertEmlToPDF {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final CustomHtmlSanitizer customHtmlSanitizer;
    private final OfficeToPdfService officeToPdfService;

    @POST
    @Path("/eml/pdf")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    @ToolIO(accepts = ToolFormat.EMAIL, produces = ToolFormat.PDF)
    @Operation(
            summary = "Convert EML/MSG to PDF",
            description =
                    "This endpoint converts EML (email) and MSG (Outlook) files to PDF format with"
                            + " extensive customization options. Features include font settings, image"
                            + " constraints, display modes, attachment handling, and HTML debug output. or MSG"
                            + " file, or HTML file.")
    public ResponseEntity<Resource> convertEmlToPdf(@BeanParam EmlToPdfRequest request) {

        MultipartFile inputFile = request.getFileInput();
        String originalFilename = inputFile.getOriginalFilename();

        // Validate input
        if (inputFile.isEmpty()) {
            log.error("No file provided for EML/MSG to PDF conversion.");
            return errorResponse(HttpStatus.BAD_REQUEST, "No file provided");
        }

        if (originalFilename == null || originalFilename.trim().isEmpty()) {
            log.error("Filename is null or empty.");
            return errorResponse(HttpStatus.BAD_REQUEST, "Please provide a valid filename");
        }

        // Validate file type - support EML and MSG (Outlook) files
        String lowerFilename = originalFilename.toLowerCase(Locale.ROOT);
        if (!lowerFilename.endsWith(".eml") && !lowerFilename.endsWith(".msg")) {
            log.error("Invalid file type for EML/MSG to PDF: {}", originalFilename);
            return errorResponse(HttpStatus.BAD_REQUEST, "Please upload a valid EML or MSG file");
        }

        String baseFilename = Filenames.toSimpleFileName(originalFilename); // Use Filenames utility

        try {
            byte[] fileBytes = inputFile.getBytes();

            if (request.isDownloadHtml()) {
                try {
                    String htmlContent =
                            EmlToPdf.convertEmlToHtml(fileBytes, request, customHtmlSanitizer);
                    log.info("Successfully converted email to HTML: {}", originalFilename);
                    TempFile tempOut = tempFileManager.createManagedTempFile(".html");
                    try {
                        Files.writeString(tempOut.getPath(), htmlContent, StandardCharsets.UTF_8);
                    } catch (Exception ex) {
                        tempOut.close();
                        throw ex;
                    }
                    return WebResponseUtils.fileToWebResponse(
                            tempOut, baseFilename + ".html", MediaType.TEXT_HTML);
                } catch (IOException | IllegalArgumentException e) {
                    log.error("HTML conversion failed for {}", originalFilename, e);
                    String detail =
                            e.getMessage() == null
                                    ? "Unknown error"
                                    : HtmlUtils.htmlEscape(e.getMessage());
                    return errorResponse(
                            HttpStatus.INTERNAL_SERVER_ERROR, "HTML conversion failed: " + detail);
                }
            }

            try {
                byte[] pdfBytes =
                        EmlToPdf.convertEmlToPdf(
                                request,
                                fileBytes,
                                pdfDocumentFactory,
                                customHtmlSanitizer,
                                html ->
                                        officeToPdfService.convertHtml(
                                                html.getBytes(StandardCharsets.UTF_8), false));

                if (pdfBytes == null || pdfBytes.length == 0) {
                    log.error("PDF conversion failed - empty output for {}", originalFilename);
                    return errorResponse(
                            HttpStatus.INTERNAL_SERVER_ERROR,
                            "PDF conversion failed - empty output");
                }
                log.info("Successfully converted email to PDF: {}", originalFilename);
                TempFile tempOut = tempFileManager.createManagedTempFile(".pdf");
                try {
                    Files.write(tempOut.getPath(), pdfBytes);
                } catch (Exception ex) {
                    tempOut.close();
                    throw ex;
                }
                return WebResponseUtils.pdfFileToWebResponse(tempOut, baseFilename + ".pdf");

            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                log.error("Email to PDF conversion was interrupted for {}", originalFilename, e);
                return errorResponse(
                        HttpStatus.INTERNAL_SERVER_ERROR, "Conversion was interrupted");
            } catch (IllegalArgumentException e) {
                String errorMessage = buildErrorMessage(e, originalFilename);
                log.warn(
                        "Email to PDF conversion rejected for {}: {}",
                        originalFilename,
                        errorMessage);
                return errorResponse(HttpStatus.BAD_REQUEST, errorMessage);
            } catch (IOException | RuntimeException e) {
                String errorMessage = buildErrorMessage(e, originalFilename);
                log.error(
                        "Email to PDF conversion failed for {}: {}",
                        originalFilename,
                        errorMessage,
                        e);
                return errorResponse(HttpStatus.INTERNAL_SERVER_ERROR, errorMessage);
            }

        } catch (IOException e) {
            log.error("File processing error for email to PDF: {}", originalFilename, e);
            return errorResponse(HttpStatus.INTERNAL_SERVER_ERROR, "File processing error");
        }
    }

    /** Error bodies are plain text whatever the request negotiates. */
    private ResponseEntity<Resource> errorResponse(HttpStatus status, String message) {
        byte[] body = message.getBytes(StandardCharsets.UTF_8);
        return ResponseEntity.status(status)
                .contentType(new MediaType(MediaType.TEXT_PLAIN, StandardCharsets.UTF_8))
                .contentLength(body.length)
                .body(new ByteArrayResource(body));
    }

    private static @NotNull String buildErrorMessage(Exception e, String originalFilename) {
        String safeFilename = HtmlUtils.htmlEscape(originalFilename);
        String exceptionMessage = e.getMessage();
        String safeExceptionMessage =
                exceptionMessage == null ? "Unknown error" : HtmlUtils.htmlEscape(exceptionMessage);
        String errorMessage;
        if (exceptionMessage != null && exceptionMessage.contains("Invalid EML")) {
            errorMessage =
                    "Invalid EML file format. Please ensure you've uploaded a valid email"
                            + " file ("
                            + safeFilename
                            + ").";
        } else {
            errorMessage = "Conversion failed for " + safeFilename + ": " + safeExceptionMessage;
        }
        return errorMessage;
    }
}
