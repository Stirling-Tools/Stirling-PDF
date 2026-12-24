package stirling.software.SPDF.controller.api.security;

import java.io.OutputStream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.security.TimestampPdfRequest;
import stirling.software.SPDF.pdf.signature.DocumentTimestamps;
import stirling.software.SPDF.service.TimestampAuthorityService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.SecurityApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@Slf4j
@SecurityApi
@RequiredArgsConstructor
public class TimestampController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TimestampAuthorityService timestampAuthority;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/timestamp-pdf",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary =
                    "Add an RFC 3161 document timestamp to a PDF. Run last: any later edit"
                            + " invalidates it",
            description =
                    "Contacts a trusted Time Stamp Authority (TSA) server and embeds an RFC 3161"
                            + " document timestamp into the PDF. Only a SHA-256 hash of the document is sent"
                            + " to the TSA - the PDF itself never leaves the server. Make the"
                            + " timestamp the last change to the file: any later edit invalidates"
                            + " it.")
    public ResponseEntity<Resource> timestampPdf(@ModelAttribute TimestampPdfRequest request)
            throws Exception {
        MultipartFile inputFile = request.getFileInput();
        String tsaUrl = timestampAuthority.resolveUrl(request.getTsaUrl());

        TempFile tempOutputFile = tempFileManager.createManagedTempFile(".pdf");
        try (PDDocument document = pdfDocumentFactory.load(inputFile);
                OutputStream outputStream =
                        java.nio.file.Files.newOutputStream(tempOutputFile.getPath())) {
            // Not strict: internal TSAs with imperfect certificates have always worked here.
            DocumentTimestamps.add(document, timestampAuthority, tsaUrl, false);
            document.saveIncremental(outputStream);
        } catch (Exception e) {
            tempOutputFile.close();
            throw e;
        }

        return WebResponseUtils.pdfFileToWebResponse(
                tempOutputFile,
                GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".pdf"));
    }
}
