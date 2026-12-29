package stirling.software.SPDF.controller.api.security;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.regex.PatternSyntaxException;
import java.util.stream.Collectors;

import org.apache.pdfbox.io.MemoryUsageSetting;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.InitBinder;
import org.springframework.web.bind.annotation.ModelAttribute;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest.ImageBox;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest.RedactStyle;
import stirling.software.SPDF.model.api.security.RedactExecuteRequest.TextRange;
import stirling.software.SPDF.model.api.security.RedactPdfRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.SecurityApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.ExceptionUtils.ToolFailedException;
import stirling.software.common.util.ImageMemoryLimit;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.util.propertyeditor.JsonListPropertyEditor;
import stirling.software.common.util.propertyeditor.JsonObjectPropertyEditor;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfPage;
import stirling.software.jpdfium.model.FlattenMode;
import stirling.software.jpdfium.model.PageSize;
import stirling.software.jpdfium.redact.PdfRedactor;
import stirling.software.jpdfium.redact.RedactOptions;
import stirling.software.jpdfium.redact.RedactResult;

import tools.jackson.core.type.TypeReference;

@SecurityApi
@Slf4j
@RequiredArgsConstructor
public class RedactController {

    private static final int IMAGE_DPI = 150;
    private static final long IMAGES_IN_MEMORY = 50L * 1024 * 1024;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final ManualRedactionService manualRedactionService;
    private final TextRedactionService textRedactionService;
    private final RedactExecuteService redactExecuteService;

    private String removeFileExtension(String filename) {
        return stirling.software.common.util.GeneralUtils.removeExtension(filename);
    }

    @InitBinder
    public void initBinder(WebDataBinder binder) {
        binder.registerCustomEditor(
                List.class,
                "ranges",
                new JsonListPropertyEditor<>(new TypeReference<List<TextRange>>() {}));
        binder.registerCustomEditor(
                List.class,
                "imageBoxes",
                new JsonListPropertyEditor<>(new TypeReference<List<ImageBox>>() {}));
        binder.registerCustomEditor(
                RedactStyle.class, "style", new JsonObjectPropertyEditor<>(RedactStyle.class));
    }

    @AutoJobPostMapping(
            value = "/auto-redact",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Redact text matching words or regex patterns",
            operationId = "redactPdfAuto",
            description =
                    "Removes matched page text and covers its location. Any failure in native"
                            + " word/regex removal rejects the request rather than returning a"
                            + " weaker redaction. convertPDFToImage=true rasterizes every output"
                            + " page.")
    public ResponseEntity<Resource> redactPdf(@ModelAttribute RedactPdfRequest request)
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
                        .filter(s -> !s.isEmpty())
                        .collect(Collectors.toList());
        // Skipping an overlong term would return 200 with that text still present.
        if (terms.stream().anyMatch(t -> t.length() > TextRedactionService.MAX_TERM_LENGTH)) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "listOfText has a term longer than "
                            + TextRedactionService.MAX_TERM_LENGTH
                            + " characters");
        }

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
                                .convertToImage(false)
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
                        if (Boolean.TRUE.equals(request.getConvertPDFToImage())) {
                            replacePagesWithImages(tempOutput);
                        }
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
                    // No fallback redaction: one that finds text the way PDFBox reads it
                    // cannot prove it removed what the engine would have, and returning it risks
                    // leaking the text.
                    throw e;
                }
            }
        } catch (IllegalArgumentException | ToolFailedException e) {
            throw e;
        } catch (Exception e) {
            log.error("Redaction operation failed: {}", e.getMessage(), e);
            throw new RuntimeException("Failed to perform PDF redaction: " + e.getMessage(), e);
        }
    }

    private void replacePagesWithImages(TempFile pdf) throws IOException {
        try (TempFile images = tempFileManager.createManagedTempFile(".pdf")) {
            try (PDDocument source = pdfDocumentFactory.load(pdf.getFile(), true);
                    PdfDocument redacted = PdfDocument.open(pdf.getPath());
                    PDDocument output =
                            pdfDocumentFactory.createNewDocumentBasedOnOldDocument(
                                    source, MemoryUsageSetting.setupMixed(IMAGES_IN_MEMORY))) {
                requirePagesFit(source);
                flattenFormFields(redacted);
                for (int i = 0; i < redacted.pageCount(); i++) {
                    addPageImage(output, redacted, i);
                }
                output.save(images.getFile());
            }
            Files.move(images.getPath(), pdf.getPath(), StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static void requirePagesFit(PDDocument document) throws IOException {
        for (int i = 0; i < document.getNumberOfPages(); i++) {
            ImageMemoryLimit.requirePageFits(document.getPage(i), i + 1, IMAGE_DPI / 72f);
        }
    }

    /** Page images leave out form fields unless they are part of the page. */
    private static void flattenFormFields(PdfDocument document) {
        for (int i = 0; i < document.pageCount(); i++) {
            try (PdfPage page = document.page(i)) {
                // Flattening resets an inherited page size to US Letter
                page.setMediaBox(page.getMediaBox());
            }
        }
        document.flatten(FlattenMode.ANNOTATIONS);
    }

    private static void addPageImage(PDDocument output, PdfDocument redacted, int index)
            throws IOException {
        PageSize size;
        BufferedImage image;
        try (PdfPage source = redacted.page(index)) {
            size = source.size();
            image = source.renderImage(IMAGE_DPI);
        }
        PDPage page = new PDPage(new PDRectangle(size.width(), size.height()));
        output.addPage(page);
        try (PDPageContentStream content = new PDPageContentStream(output, page)) {
            content.drawImage(
                    LosslessFactory.createFromImage(output, image),
                    0,
                    0,
                    size.width(),
                    size.height());
        }
    }

    @AutoJobPostMapping(
            value = "/redact-execute",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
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
    public ResponseEntity<Resource> executeRedaction(@ModelAttribute RedactExecuteRequest request)
            throws IOException {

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
}
