package stirling.software.SPDF.controller.api.security;

import java.awt.Color;
import java.io.IOException;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.PatternSyntaxException;
import java.util.stream.Collectors;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageTree;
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
import stirling.software.SPDF.model.PDFText;
import stirling.software.SPDF.model.api.security.ManualRedactPdfRequest;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest.ImageBox;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest.RedactStyle;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest.TextRange;
import stirling.software.SPDF.model.api.security.RedactPdfRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.api.security.RedactionArea;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.ExceptionUtils.ToolFailedException;
import stirling.software.common.util.PdfUtils;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.FormFields;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.redact.PdfRedactor;
import stirling.software.jpdfium.redact.RedactOptions;
import stirling.software.jpdfium.redact.RedactResult;

import tools.jackson.core.type.TypeReference;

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
@Slf4j
@RequiredArgsConstructor
public class RedactController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final ManualRedactionService manualRedactionService;
    private final TextRedactionService textRedactionService;
    private final RedactExecuteService redactExecuteService;

    private String removeFileExtension(String filename) {
        return stirling.software.common.util.GeneralUtils.removeExtension(filename);
    }

    @POST
    @Path("/redact")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            operationId = "redactPdfManual",
            summary = "Remove content under selected areas or wipe whole pages",
            description =
                    "Removes covered page content from selected areas and wipes selected whole"
                            + " pages. An affected page may be rasterized if native region removal"
                            + " cannot safely clear it. convertPDFToImage=true rasterizes every"
                            + " output page.")
    public ResponseEntity<Resource> redactPDF(@BeanParam ManualRedactPdfRequest request)
            throws IOException {
        if (request.getRedactions() == null) {
            request.setRedactions(
                    FormFields.jsonList("redactions", new TypeReference<List<RedactionArea>>() {}));
        }

        MultipartFile file = request.getFileInput();

        try (PDDocument document = pdfDocumentFactory.load(file)) {
            PDPageTree allPages = document.getDocumentCatalog().getPages();

            manualRedactionService.redactPages(request, document, allPages);
            manualRedactionService.redactAreas(request.getRedactions(), document, allPages);

            if (Boolean.TRUE.equals(request.getConvertPDFToImage())) {
                try (PDDocument convertedPdf = PdfUtils.convertPdfToPdfImage(document)) {
                    return WebResponseUtils.pdfDocToWebResponse(
                            convertedPdf,
                            removeFileExtension(
                                            Objects.requireNonNull(
                                                    Filenames.toSimpleFileName(
                                                            file.getOriginalFilename())))
                                    + ".pdf",
                            tempFileManager);
                }
            }

            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    removeFileExtension(
                                    Objects.requireNonNull(
                                            Filenames.toSimpleFileName(file.getOriginalFilename())))
                            + ".pdf",
                    tempFileManager);
        }
    }

    @POST
    @Path("/auto-redact")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Redact text matching words or regex patterns",
            operationId = "redactPdfAuto",
            description =
                    "Removes matched page text and covers its location. Verification failures"
                            + " in native word/regex removal reject the request. Other native failures"
                            + " fall back to region content removal or rasterization."
                            + " convertPDFToImage=true rasterizes every output page.")
    public ResponseEntity<Resource> redactPdf(@BeanParam RedactPdfRequest request)
            throws ToolFailedException {
        if (request.getFileInput() == null || request.getFileInput().isEmpty()) {
            log.error("File input is null or empty");
            throw ExceptionUtils.createFileNullOrEmptyException();
        }

        String rawListOfText = request.getListOfText();
        if (rawListOfText == null || rawListOfText.trim().isEmpty()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.redaction.no.patterns", "No text patterns provided for redaction");
        }

        List<String> terms =
                Arrays.stream(rawListOfText.split("\n"))
                        .map(String::trim)
                        .filter(s -> !s.isEmpty() && s.length() <= 4096)
                        .collect(Collectors.toList());

        if (terms.isEmpty()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.redaction.no.patterns", "No text patterns provided for redaction");
        }

        boolean useRegex = Boolean.TRUE.equals(request.getUseRegex());
        boolean wholeWordSearchBool = Boolean.TRUE.equals(request.getWholeWordSearch());
        boolean caseSensitive = Boolean.TRUE.equals(request.getCaseSensitive());

        if (useRegex) {
            for (String term : terms) {
                try {
                    RegexPatternUtils.getInstance().getPattern(term);
                } catch (PatternSyntaxException e) {
                    // The error is logged, so it names the problem rather than the search term.
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.redaction.no.patterns",
                            "Invalid regex pattern: "
                                    + e.getDescription()
                                    + " near index "
                                    + e.getIndex());
                }
            }
        }

        String filename =
                removeFileExtension(
                                Objects.requireNonNull(
                                        Filenames.toSimpleFileName(
                                                request.getFileInput().getOriginalFilename())))
                        + ".pdf";

        Color redactColor = ManualRedactionService.decodeOrDefault(request.getRedactColor());
        int boxColorInt = redactColor.getRGB();

        try (PDDocument document = pdfDocumentFactory.load(request.getFileInput())) {
            if (document == null) {
                log.error("Failed to load PDF document");
                throw ExceptionUtils.createPdfCorruptedException(
                        "during redaction", new IOException("Failed to load PDF document"));
            }

            try (TempFile tempInput = tempFileManager.createManagedTempFile(".pdf")) {
                try {
                    request.getFileInput().transferTo(tempInput.getFile());
                } catch (Exception e) {
                    document.save(tempInput.getFile());
                }

                RedactOptions options =
                        RedactOptions.builder()
                                .addWords(terms)
                                .useRegex(useRegex)
                                .wholeWord(wholeWordSearchBool)
                                .caseSensitive(caseSensitive)
                                .boxColor(boxColorInt)
                                .padding(request.getCustomPadding())
                                .removeContent(true)
                                .convertToImage(Boolean.TRUE.equals(request.getConvertPDFToImage()))
                                .normalizeFonts(false)
                                .fixToUnicode(false)
                                .glyphAware(true)
                                .ligatureAware(true)
                                .bidiAware(true)
                                .graphemeSafe(true)
                                .sanitizeStructure(false) // WIP/Experimental API
                                .redactMetadata(true)
                                .build();

                TempFile tempOutput = tempFileManager.createManagedTempFile(".pdf");
                try {
                    try (PdfDocument checkDoc = PdfDocument.open(tempInput.getFile().toPath())) {
                        if (checkDoc.pageCount() <= 0) {
                            throw new IOException("Invalid or empty PDF document");
                        }
                    }

                    log.debug(
                            "Calling JPDFium PdfRedactor.redact in RedactController (terms={})",
                            terms);
                    RedactResult result = PdfRedactor.redact(tempInput.getFile().toPath(), options);
                    log.debug(
                            "JPDFium auto-redact complete (matches={})",
                            result != null ? result.totalMatches() : -1);
                    if (result == null) {
                        throw new IOException("JPDFium auto-redact returned null result");
                    }
                    try {
                        TextRedactionService.requireVerified(result.pageResults());
                        result.save(tempOutput.getFile().toPath());
                        log.info(
                                "JPDFium auto-redact: {} matches processed into {}",
                                result.totalMatches(),
                                filename);
                        return withMatchCount(
                                WebResponseUtils.pdfFileToWebResponse(tempOutput, filename),
                                result.totalMatches());
                    } finally {
                        if (result.document() != null) {
                            result.document().close();
                        }
                    }
                } catch (ToolFailedException e) {
                    tempOutput.close();
                    throw e;
                } catch (Exception e) {
                    tempOutput.close();
                    TextRedactionService.rejectUnverifiable(e);
                    log.warn(
                            "JPDFium native redaction fell back to manual redaction service: {}",
                            e.getMessage());
                    Map<Integer, List<PDFText>> foundTexts =
                            textRedactionService.findTextToRedact(
                                    document,
                                    terms.toArray(new String[0]),
                                    useRegex,
                                    wholeWordSearchBool,
                                    caseSensitive);
                    TempFile finalized =
                            manualRedactionService.finalizeRedaction(
                                    document,
                                    foundTexts,
                                    request.getRedactColor(),
                                    request.getCustomPadding(),
                                    request.getConvertPDFToImage(),
                                    false);
                    int matches = foundTexts.values().stream().mapToInt(List::size).sum();
                    return withMatchCount(
                            WebResponseUtils.pdfFileToWebResponse(finalized, filename), matches);
                }
            }
        } catch (IllegalArgumentException | ToolFailedException e) {
            throw e;
        } catch (Exception e) {
            log.error("Redaction operation failed: {}", e.getMessage(), e);
            throw new RuntimeException("Failed to perform PDF redaction: " + e.getMessage(), e);
        }
    }

    @POST
    @Path("/redact-execute")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            operationId = "redactExecute",
            summary = "Execute a unified redaction plan on a PDF",
            description =
                    "Redacts exact text, regex matches, anchored ranges, image regions and whole"
                            + " pages. AUTO removes covered page content, with per-page rasterization"
                            + " when needed. OVERLAY_ONLY skips removal for text/range/image boxes;"
                            + " whole-page wipes still remove page content. style.convertToImage=true"
                            + " or IMAGE_FINALIZE rasterizes every output page. Verification failures"
                            + " in native word/regex removal reject the request.")
    public ResponseEntity<Resource> executeRedaction(@BeanParam RedactExecuteRequest request)
            throws IOException {
        bindJsonFields(request);

        if (request.getFileInput() == null) {
            throw ExceptionUtils.createFileNullOrEmptyException();
        }

        String filename =
                removeFileExtension(
                                Objects.requireNonNull(
                                        Filenames.toSimpleFileName(
                                                request.getFileInput().getOriginalFilename())))
                        + ".pdf";

        RedactExecuteService.Outcome outcome = redactExecuteService.executeWithOutcome(request);
        ResponseEntity<Resource> response =
                WebResponseUtils.pdfFileToWebResponse(outcome.file(), filename);
        // Only a text-only plan can be judged by its match count.
        return outcome.textOnly() ? withMatchCount(response, outcome.textMatches()) : response;
    }

    /** How many matches were redacted; callers can tell "nothing matched" from success. */
    static final String MATCHES_HEADER = "X-Stirling-Redaction-Matches";

    private static <T> ResponseEntity<T> withMatchCount(ResponseEntity<T> response, long matches) {
        return ResponseEntity.status(response.getStatusCode())
                .headers(
                        h -> {
                            h.addAll(response.getHeaders());
                            h.set(MATCHES_HEADER, Long.toString(matches));
                        })
                .body(response.getBody());
    }

    // Main bound these JSON form fields with @InitBinder editors; absent fields keep defaults.
    static void bindJsonFields(RedactExecuteRequest request) {
        List<TextRange> ranges =
                FormFields.jsonList("ranges", new TypeReference<List<TextRange>>() {});
        if (ranges != null) {
            request.setRanges(ranges);
        }
        List<ImageBox> imageBoxes =
                FormFields.jsonList("imageBoxes", new TypeReference<List<ImageBox>>() {});
        if (imageBoxes != null) {
            request.setImageBoxes(imageBoxes);
        }
        RedactStyle style = FormFields.jsonObject("style", RedactStyle.class);
        if (style != null) {
            request.setStyle(style);
        }
        // Null skips image redaction; an empty list means every page
        if (!FormFields.present("redactImagePages")) {
            request.setRedactImagePages(null);
        }
    }
}
