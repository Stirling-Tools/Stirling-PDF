package stirling.software.proprietary.controller.api.security;

import java.io.IOException;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.model.api.ua.AccessibilityReport;
import stirling.software.proprietary.model.api.ua.AccessibilityReportRequest;
import stirling.software.proprietary.pdf.ua.PdfUaProfile;
import stirling.software.proprietary.service.ua.AccessibilityAuditService;

/** Reports how accessible a document is, without modifying it. */
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/security")
@Tag(
        name = "Security",
        description =
                """
                Protect and clean PDFs: passwords, digital signatures, redaction, and sanitizing.
                These endpoints help you control who can open a file, what they can do with it, and remove sensitive content when needed.

                Typical uses:
                • Add or remove a password on a PDF
                • Redact personal or confidential information (manually or automatically)
                • Validate or remove digital signatures
                • Sanitize a PDF to strip scripts and embedded content
                """)
@RequiredArgsConstructor
@Slf4j
public class AccessibilityReportController {

    private final AccessibilityAuditService auditService;

    @ToolIO(produces = ToolFormat.JSON)
    @Operation(
            summary = "Report a document's accessibility standing",
            description =
                    "Validates the document against PDF/UA and reports what fails, which failures"
                            + " can be fixed automatically, and which checks still need a person."
                            + " Does not modify the file.")
    // Costs a full veraPDF pass plus the converter's own layout analysis over every page.
    @POST
    @Path("/accessibility-report")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    public ResponseEntity<AccessibilityReport> report(
            @BeanParam AccessibilityReportRequest request) {

        MultipartFile file = request.getFileInput();
        if (file == null || file.isEmpty()) {
            throw ExceptionUtils.createPdfFileRequiredException();
        }
        PdfUaProfile profile = PdfUaProfile.fromRequest(request.getProfile());
        try {
            AccessibilityReport report = auditService.audit(file.getBytes(), profile);
            log.info(
                    "Accessibility report for '{}': tagged={}, {} issue(s)",
                    file.getOriginalFilename(),
                    report.isTagged(),
                    report.getIssues().size());
            return ResponseEntity.ok(report);
        } catch (IOException e) {
            throw ExceptionUtils.createRuntimeException(
                    "error.ioException", "Could not read the PDF: {0}", e, e.getMessage());
        }
    }
}
