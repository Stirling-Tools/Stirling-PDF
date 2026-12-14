package stirling.software.SPDF.controller.api.security;

import java.io.IOException;
import java.io.InputStream;
import java.util.List;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.security.PDFVerificationRequest;
import stirling.software.SPDF.model.api.security.PDFVerificationResult;
import stirling.software.SPDF.service.VeraPDFService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.SecurityApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.util.ExceptionUtils;

@SecurityApi
@RequiredArgsConstructor
@Slf4j
public class VerifyPDFController {

    private final ObjectProvider<VeraPDFService> veraPDFServiceProvider;

    @ToolIO(produces = ToolFormat.JSON)
    @Operation(
            summary = "Verify PDF Standards Compliance",
            description =
                    "Validates PDF files against the standards declared in their metadata."
                            + " Automatically detects PDF/A, PDF/UA-1, PDF/UA-2, and WTPDF standards from the"
                            + " document's XMP metadata and validates compliance.")
    @AutoJobPostMapping(
            value = "/verify-pdf",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    public ResponseEntity<List<PDFVerificationResult>> verifyPDF(
            @ModelAttribute PDFVerificationRequest request) {

        MultipartFile file = request.getFileInput();

        if (file == null || file.isEmpty()) {
            throw ExceptionUtils.createRuntimeException(
                    "error.pdfRequired", "PDF file is required", null);
        }

        VeraPDFService veraPDFService = veraPDFServiceProvider.getIfAvailable();
        if (veraPDFService == null) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_IMPLEMENTED,
                    "PDF validation (veraPDF) is not included in this build");
        }

        try {
            log.info("Detecting and verifying standards in PDF '{}'", file.getOriginalFilename());

            List<PDFVerificationResult> results;
            try (InputStream in = file.getInputStream()) {
                results = veraPDFService.validatePDF(in);
            }

            log.info(
                    "Verification complete for '{}': {} standard(s) checked",
                    file.getOriginalFilename(),
                    results.size());

            return ResponseEntity.ok(results);

        } catch (VeraPDFService.ValidationFailedException e) {
            log.error("Validation exception for file: {}", file.getOriginalFilename(), e);
            throw ExceptionUtils.createRuntimeException(
                    "error.validationFailed", "PDF validation failed: {0}", e, e.getMessage());
        } catch (VeraPDFService.ModelParseFailedException e) {
            log.error("Model parsing exception for file: {}", file.getOriginalFilename(), e);
            throw ExceptionUtils.createRuntimeException(
                    "error.modelParsingFailed", "PDF model parsing failed: {0}", e, e.getMessage());
        } catch (VeraPDFService.EncryptedDocumentException e) {
            log.error("Encrypted PDF exception for file: {}", file.getOriginalFilename(), e);
            throw ExceptionUtils.createRuntimeException(
                    "error.encryptedPdf",
                    "Cannot verify encrypted PDF. Please remove password first: {0}",
                    e,
                    e.getMessage());
        } catch (IOException e) {
            log.error("IO exception for file: {}", file.getOriginalFilename(), e);
            throw ExceptionUtils.createRuntimeException(
                    "error.ioException",
                    "IO error during PDF verification: {0}",
                    e,
                    e.getMessage());
        }
    }
}
