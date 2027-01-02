package stirling.software.SPDF.controller.api.misc;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Set;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdmodel.PDDocument;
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
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.api.PDFFile;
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
import stirling.software.jpdfium.doc.PdfRepair;
import stirling.software.jpdfium.doc.RepairResult;
import stirling.software.officeconvert.optimize.PdfOptimizer;

@MiscApi
@Slf4j
@RequiredArgsConstructor
public class RepairController {

    // JPDFium's NORMALIZE_XREF | FIX_STARTXREF; the library keeps these constants private.
    private static final int JPDFIUM_REPAIR_FLAGS = 0x0002 | 0x0004;

    private static final Set<String> PLACEHOLDER_OPERATORS = Set.of("q", "Q", "cm");

    private static final Duration OFFICE_CONVERT_TIMEOUT = Duration.ofMinutes(10);

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final EndpointConfiguration endpointConfiguration;

    @FunctionalInterface
    private interface RepairStep {
        boolean repair(Path input, Path output) throws IOException, InterruptedException;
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
                    "This endpoint repairs a given PDF file in-process with Office Convert, falling"
                            + " back to JPDFium (qpdf-based), then PDFBox, and Ghostscript only when"
                            + " it is installed. No external tool is required.")
    public ResponseEntity<Resource> repairPdf(@ModelAttribute PDFFile file)
            throws IOException, InterruptedException {
        MultipartFile inputFile = file.getFileInput();

        TempFile tempOutputFile = new TempFile(tempFileManager, ".pdf");
        try (TempFile tempInputFile = new TempFile(tempFileManager, ".pdf")) {
            inputFile.transferTo(tempInputFile.getFile());
            Path input = tempInputFile.getPath();
            Path output = tempOutputFile.getPath();

            // Ordered by how much each recovered on a corpus of damaged PDFs.
            List<RepairStep> steps =
                    List.of(
                            this::repairWithOfficeConvert,
                            this::repairWithJpdfium,
                            this::repairWithPdfBox,
                            this::repairWithGhostscript);
            boolean repaired = false;
            for (RepairStep step : steps) {
                Files.write(output, new byte[0]);
                if (step.repair(input, output) && Files.size(output) > 0) {
                    repaired = true;
                    break;
                }
            }
            if (!repaired) {
                // Coded, so the caller can say why rather than showing a bare 500.
                throw ExceptionUtils.createPdfUnrepairableException();
            }

            return WebResponseUtils.pdfFileToWebResponse(
                    tempOutputFile,
                    GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".pdf"));
        } catch (IOException | InterruptedException | RuntimeException e) {
            tempOutputFile.close();
            throw e;
        }
    }

    /** Rebuilds xref, page tree and stream lengths; keeps forms, metadata and encryption. */
    private boolean repairWithOfficeConvert(Path input, Path output) throws IOException {
        PdfOptimizer.Options options =
                PdfOptimizer.Options.defaults()
                        .timeout(OFFICE_CONVERT_TIMEOUT)
                        .keepPrivateData(true)
                        .alwaysRewrite(true);
        try {
            PdfOptimizer.Result result = PdfOptimizer.optimize(input, output, options);
            // Not rewritten means it copied the input, e.g. a signed PDF it will not touch.
            log.debug(
                    "Office Convert repair: rewritten={}, warnings={}",
                    result.rewritten(),
                    result.warnings());
            return result.rewritten() && (result.warnings().isEmpty() || !isBlank(output));
        } catch (InterruptedIOException e) {
            throw e;
        } catch (IOException | RuntimeException e) {
            log.warn("Office Convert repair failed, trying JPDFium: {}", e.getMessage());
            return false;
        }
    }

    /** qpdf's recovery, linked into JPDFium, so no qpdf binary is needed. */
    private boolean repairWithJpdfium(Path input, Path output) {
        try {
            if (!PdfRepair.isSupported()) {
                return false;
            }
            RepairResult.Status status = PdfRepair.repairFile(input, output, JPDFIUM_REPAIR_FLAGS);
            return status != RepairResult.Status.FAILED && Files.exists(output);
        } catch (IOException | RuntimeException | LinkageError e) {
            log.warn("JPDFium repair failed, trying PDFBox: {}", e.getMessage());
            return false;
        }
    }

    private boolean repairWithPdfBox(Path input, Path output) throws IOException {
        try (var document = pdfDocumentFactory.load(input.toFile())) {
            document.save(output.toFile());
            return true;
        } catch (ExceptionUtils.PdfPasswordException e) {
            // A locked file is not a damaged one, and no later step can open it either.
            throw e;
        } catch (IOException | RuntimeException e) {
            log.warn("PDFBox repair failed: {}", e.getMessage());
            return false;
        }
    }

    /** Last resort only: it re-distils the file and drops form fields. */
    private boolean repairWithGhostscript(Path input, Path output)
            throws IOException, InterruptedException {
        if (!endpointConfiguration.isGroupEnabled("Ghostscript")) {
            return false;
        }
        List<String> command =
                List.of("gs", "-o", output.toString(), "-sDEVICE=pdfwrite", input.toString());
        try {
            ProcessExecutorResult result =
                    ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT)
                            .runCommandWithOutputHandling(command);
            return result.getRc() == 0 && !isBlankPlaceholder(output);
        } catch (IOException | RuntimeException e) {
            // Its stderr names temp paths, so it is logged rather than returned.
            log.warn("Ghostscript repair failed: {}", e.getMessage());
            return false;
        }
    }

    /** Ghostscript exits 0 with one empty page when it could not read any page. */
    private static boolean isBlankPlaceholder(Path output) throws IOException {
        try (PDDocument document = Loader.loadPDF(output.toFile())) {
            return document.getNumberOfPages() <= 1 && hasNoContent(document);
        }
    }

    private static boolean isBlank(Path output) {
        try (PDDocument document = Loader.loadPDF(output.toFile())) {
            return hasNoContent(document);
        } catch (IOException | RuntimeException e) {
            log.warn("Could not inspect Office Convert output: {}", e.getMessage());
            return true;
        }
    }

    private static boolean hasNoContent(PDDocument document) throws IOException {
        for (int i = 0; i < document.getNumberOfPages(); i++) {
            boolean hasContent =
                    new PDFStreamParser(document.getPage(i))
                            .parse().stream()
                                    .filter(Operator.class::isInstance)
                                    .map(token -> ((Operator) token).getName())
                                    .anyMatch(op -> !PLACEHOLDER_OPERATORS.contains(op));
            if (hasContent) {
                return false;
            }
        }
        return true;
    }
}
