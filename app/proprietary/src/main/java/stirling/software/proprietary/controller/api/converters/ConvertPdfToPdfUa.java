package stirling.software.proprietary.controller.api.converters;

import java.io.IOException;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.model.api.converters.PdfToPdfUaRequest;
import stirling.software.proprietary.model.api.ua.PdfUaConversionOutcome;
import stirling.software.proprietary.pdf.ua.PdfUaProfile;
import stirling.software.proprietary.pdf.ua.TaggingOptions;
import stirling.software.proprietary.service.ua.PdfUaConversionService;

/** Converts a PDF to PDF/UA; response headers say whether the result actually conforms. */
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
public class ConvertPdfToPdfUa {

    private static final String HEADER_DECLARED = "X-Stirling-UA-Declared";
    private static final String HEADER_FAILURES = "X-Stirling-UA-Failures";
    private static final String HEADER_ALT_NEEDED = "X-Stirling-UA-Figures-Needing-Alt";
    private static final String HEADER_WARNINGS = "X-Stirling-UA-Warnings";

    /** Any line ending, so descriptions pasted from any platform parse the same. */
    private static final Pattern NEWLINE = Pattern.compile("\\R");

    private final PdfUaConversionService conversionService;
    private final TempFileManager tempFileManager;

    @POST
    @Path("/pdf/ua")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Make a PDF accessible for screen readers (tagged PDF/UA-1 or PDF/UA-2)",
            description =
                    "Tags the document, marks decorative content as artifacts and embeds"
                            + " fonts, then validates. PDF/UA is declared only if validation passes"
                            + " (see the X-Stirling-UA-Declared header). Figures without alt text"
                            + " block it unless altText is given or figurePolicy=mark-decorative.")
    public ResponseEntity<Resource> pdfToPdfUa(@BeanParam PdfToPdfUaRequest request)
            throws IOException {

        MultipartFile input = request.getFileInput();
        if (input == null || input.isEmpty()) {
            throw ExceptionUtils.createPdfFileRequiredException();
        }

        String originalName = Filenames.toSimpleFileName(input.getOriginalFilename());
        String stem = stripExtension(originalName == null ? "document" : originalName);
        PdfUaProfile profile = PdfUaProfile.fromRequest(request.getProfile());

        TaggingOptions options =
                TaggingOptions.builder()
                        .profile(profile)
                        .title(request.getTitle())
                        .fallbackTitle(stem)
                        // Only used when the document declares no language of its own.
                        .language(
                                request.getLanguage() == null || request.getLanguage().isBlank()
                                        ? "en-US"
                                        : request.getLanguage())
                        .overrideLanguage(
                                request.getOverrideLanguage() != null
                                        && request.getOverrideLanguage())
                        .existingTags(existingTags(request.getExistingTags()))
                        .figurePolicy(figurePolicy(request.getFigurePolicy()))
                        .embedFonts(request.getEmbedFonts() == null || request.getEmbedFonts())
                        .altTextByFigure(parseAltText(request.getAltText()))
                        .build();

        PdfUaConversionOutcome outcome = conversionService.convert(input.getBytes(), options);

        log.info(
                "Converted '{}' to {}: declared={}, {} remaining failure(s)",
                originalName,
                profile.displayName(),
                outcome.declared(),
                outcome.validation().totalFailures());

        outcome.warnings().forEach(warning -> log.info("PDF/UA warning: {}", warning));

        // Streamed from a temp file so a large conversion does not hold a second heap copy.
        TempFile tempOut = tempFileManager.createManagedTempFile(".pdf");
        try {
            Files.write(tempOut.getPath(), outcome.pdfBytes());
        } catch (IOException e) {
            tempOut.close();
            throw e;
        }
        ResponseEntity<Resource> response =
                WebResponseUtils.pdfFileToWebResponse(tempOut, stem + ".pdf");

        return ResponseEntity.status(response.getStatusCode())
                .headers(response.getHeaders())
                .header(HEADER_DECLARED, String.valueOf(outcome.declared()))
                .header(HEADER_FAILURES, String.valueOf(outcome.validation().totalFailures()))
                .header(
                        HEADER_ALT_NEEDED,
                        String.valueOf(outcome.tagging().figuresNeedingAltText()))
                // Count only: warning text is multi-line prose, which HTTP headers mangle.
                .header(HEADER_WARNINGS, String.valueOf(outcome.warnings().size()))
                .body(response.getBody());
    }

    /**
     * Parses newline-separated {@code key=description} pairs, keyed as the report hands them out.
     * Only the first "=" splits, since a description may contain one.
     */
    public static Map<String, String> parseAltText(String raw) {
        if (raw == null || raw.isBlank()) {
            return Map.of();
        }
        Map<String, String> parsed = new LinkedHashMap<>();
        for (String line : NEWLINE.split(raw)) {
            int split = line.indexOf('=');
            if (split <= 0) {
                continue;
            }
            String key = line.substring(0, split).strip();
            String description = line.substring(split + 1).strip();
            if (!key.isEmpty() && !description.isEmpty()) {
                parsed.put(key, description);
            }
        }
        return parsed;
    }

    private static TaggingOptions.ExistingTags existingTags(String value) {
        if (value == null) {
            return TaggingOptions.ExistingTags.AUTO;
        }
        return switch (value.trim().toLowerCase()) {
            case "keep" -> TaggingOptions.ExistingTags.KEEP;
            case "rebuild" -> TaggingOptions.ExistingTags.REBUILD;
            default -> TaggingOptions.ExistingTags.AUTO;
        };
    }

    private static TaggingOptions.FigurePolicy figurePolicy(String value) {
        if (value != null && value.trim().equalsIgnoreCase("mark-decorative")) {
            return TaggingOptions.FigurePolicy.MARK_DECORATIVE;
        }
        return TaggingOptions.FigurePolicy.REQUIRE_ALT;
    }

    private static String stripExtension(String filename) {
        int dot = filename.lastIndexOf('.');
        return dot > 0 ? filename.substring(0, dot) : filename;
    }
}
