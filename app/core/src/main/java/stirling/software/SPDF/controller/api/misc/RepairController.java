package stirling.software.SPDF.controller.api.misc;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.security.PDFPasswordRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.ProcessExecutor;
import stirling.software.common.util.ProcessExecutor.ProcessExecutorResult;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@MiscApi
@Slf4j
@RequiredArgsConstructor
public class RepairController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final EndpointConfiguration endpointConfiguration;

    private boolean isGhostscriptEnabled() {
        return endpointConfiguration.isGroupEnabled("Ghostscript");
    }

    private boolean isQpdfEnabled() {
        return endpointConfiguration.isGroupEnabled("qpdf");
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/repair",
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Repair a PDF file",
            description =
                    "This endpoint repairs a given PDF file by running Ghostscript (primary), qpdf"
                            + " (fallback), or PDFBox (if no external tools available). The PDF is first saved"
                            + " to a temporary location, repaired, read back, and then returned as a response."
                            + " When a password is sent, empty for a file that only restricts"
                            + " permissions, only qpdf is used and the output keeps the input's"
                            + " encryption.")
    public ResponseEntity<Resource> repairPdf(@ModelAttribute PDFPasswordRequest file)
            throws IOException, InterruptedException {
        MultipartFile inputFile = file.getFileInput();
        String password = file.getPassword();

        TempFile tempOutputFile = new TempFile(tempFileManager, ".pdf");
        try (TempFile tempInputFile = new TempFile(tempFileManager, ".pdf")) {

            // Save the uploaded file to the temporary location
            inputFile.transferTo(tempInputFile.getFile());

            boolean repairSuccess = false;

            if (password != null) {
                repairProtected(tempInputFile, tempOutputFile, password);
                repairSuccess = true;
            }

            // Try Ghostscript first if available
            if (!repairSuccess && isGhostscriptEnabled()) {
                try {
                    List<String> gsCommand = new ArrayList<>();
                    gsCommand.add("gs");
                    gsCommand.add("-o");
                    gsCommand.add(tempOutputFile.getPath().toString());
                    gsCommand.add("-sDEVICE=pdfwrite");
                    gsCommand.add(tempInputFile.getPath().toString());

                    ProcessExecutorResult gsResult =
                            ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT)
                                    .runCommandWithOutputHandling(gsCommand);

                    if (gsResult.getRc() == 0) {
                        repairSuccess = true;
                    }
                } catch (Exception e) {
                    // Log and continue to QPDF fallback
                    log.warn("Ghostscript repair failed, trying QPDF fallback: ", e);
                }
            }

            // Fallback to QPDF if Ghostscript failed or not available
            if (!repairSuccess && isQpdfEnabled()) {
                List<String> qpdfCommand = new ArrayList<>();
                qpdfCommand.add("qpdf");
                // No --replace-input: it edits the input in place and takes no output path, so
                // passing one made every fallback die before qpdf read a byte.
                qpdfCommand.add("--qdf"); // Linearizes and normalizes PDF structure
                qpdfCommand.add("--object-streams=disable"); // Can help with some corruptions
                qpdfCommand.add(tempInputFile.getPath().toString());
                qpdfCommand.add(tempOutputFile.getPath().toString());

                try {
                    ProcessExecutorResult qpdfResult =
                            ProcessExecutor.getInstance(ProcessExecutor.Processes.QPDF)
                                    .runCommandWithOutputHandling(qpdfCommand);

                    // qpdf exits 3 for warnings it recovered from, which is a repaired file.
                    repairSuccess = qpdfResult.getRc() == 0 || qpdfResult.getRc() == 3;
                } catch (IOException | RuntimeException e) {
                    // A non-zero exit throws rather than returning, and its stderr names temp
                    // paths. An interrupt is left to propagate: a cancelled job is not a refusal.
                    log.warn("QPDF repair failed: ", e);
                }
            }

            // Use PDFBox as last resort if no external tools are available
            if (!repairSuccess) {
                if (!isGhostscriptEnabled() && !isQpdfEnabled()) {
                    // Basic PDFBox repair - load and save to fix structural issues
                    try (var document = pdfDocumentFactory.load(tempInputFile.getFile())) {
                        document.save(tempOutputFile.getFile());
                        repairSuccess = true;
                    }
                } else {
                    // Coded, so the caller can say why rather than showing a bare 500: every tool
                    // present has tried this document and declined it.
                    throw ExceptionUtils.createPdfUnrepairableException();
                }
            }

            // Return the repaired PDF as a streaming response
            return WebResponseUtils.pdfFileToWebResponse(
                    tempOutputFile,
                    GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".pdf"));
        } catch (IOException | InterruptedException e) {
            tempOutputFile.close();
            throw e;
        } catch (RuntimeException e) {
            tempOutputFile.close();
            throw e;
        }
    }

    /**
     * Ghostscript and PDFBox both write unencrypted output, so a protected file goes to qpdf alone,
     * which keeps the input's encryption. The password goes in a file because commands are logged.
     */
    private void repairProtected(TempFile input, TempFile output, String password)
            throws IOException, InterruptedException {
        if (!isQpdfEnabled()) {
            throw ExceptionUtils.createPdfUnrepairableException();
        }
        try (TempFile passwordFile = new TempFile(tempFileManager, ".txt")) {
            Files.writeString(passwordFile.getPath(), password, StandardCharsets.UTF_8);
            List<String> qpdfCommand =
                    List.of(
                            "qpdf",
                            "--password-file=" + passwordFile.getPath(),
                            "--object-streams=disable",
                            input.getPath().toString(),
                            output.getPath().toString());
            ProcessExecutorResult result;
            try {
                result =
                        ProcessExecutor.getInstance(ProcessExecutor.Processes.QPDF)
                                .runCommandWithOutputHandling(qpdfCommand);
            } catch (IOException e) {
                if (passwordRejected(input, passwordFile)) {
                    throw ExceptionUtils.createPdfPasswordException(e);
                }
                log.warn("QPDF repair of a protected PDF failed: ", e);
                throw ExceptionUtils.createPdfUnrepairableException();
            }
            if (result.getRc() != 0 && result.getRc() != 3) {
                throw ExceptionUtils.createPdfUnrepairableException();
            }
        }
    }

    /**
     * qpdf exits 2 for a wrong password and for an unreadable file alike. --requires-password
     * separates them: it exits 0 only when the file is encrypted and the password does not open it.
     */
    private boolean passwordRejected(TempFile input, TempFile passwordFile)
            throws InterruptedException {
        try {
            return ProcessExecutor.getInstance(ProcessExecutor.Processes.QPDF)
                            .runCommandWithOutputHandling(
                                    List.of(
                                            "qpdf",
                                            "--requires-password",
                                            "--password-file=" + passwordFile.getPath(),
                                            input.getPath().toString()))
                            .getRc()
                    == 0;
        } catch (IOException e) {
            return false;
        }
    }
}
