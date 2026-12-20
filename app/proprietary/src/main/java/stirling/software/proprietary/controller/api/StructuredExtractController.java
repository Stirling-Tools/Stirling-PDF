package stirling.software.proprietary.controller.api;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.proprietary.model.api.ai.AiPageText;
import stirling.software.proprietary.service.AiEngineClient;
import stirling.software.proprietary.service.AiFeatureGate;
import stirling.software.proprietary.service.AiToolInputValidator;
import stirling.software.proprietary.service.PdfContentExtractor;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Extracts structured JSON from a PDF against a caller-supplied JSON Schema.
 *
 * <p>Java loads the PDF, extracts the selected pages' text and sends only that text, the schema and
 * optional instructions to the engine's {@code /api/v1/documents/extract} endpoint. The engine's
 * JSON response is returned verbatim as {@code application/json}. Blank pages stay in the payload
 * as empty text so page scope still yields one item per selected page.
 *
 * <p>Limits mirror the engine contract: at most {@value #MAX_PAGES} pages, {@value #MAX_CHARACTERS}
 * characters of extracted text, a {@value #MAX_SCHEMA_CHARS}-character schema that must parse as a
 * JSON object, and {@value #MAX_INSTRUCTIONS_CHARS} characters of instructions.
 */
@Slf4j
@RestController
@RequestMapping("/api/v1/ai/tools")
@Tag(name = "AI Tools", description = "Dispatchable AI-backed tools.")
public class StructuredExtractController {

    static final int MAX_PAGES = 200;
    static final int MAX_CHARACTERS = 200_000;
    static final int MAX_SCHEMA_CHARS = 65_536;
    static final int MAX_INSTRUCTIONS_CHARS = 2_000;

    private static final String EXTRACT_ENDPOINT = "/api/v1/documents/extract";
    private static final Pattern PAGE_RANGE_PATTERN = Pattern.compile("^(\\d+)(?:-(\\d+))?$");

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final PdfContentExtractor pdfContentExtractor;
    private final AiEngineClient aiEngineClient;
    private final AiFeatureGate aiFeatureGate;
    private final ObjectMapper objectMapper;
    private final UserServiceInterface userService;

    public StructuredExtractController(
            CustomPDFDocumentFactory pdfDocumentFactory,
            PdfContentExtractor pdfContentExtractor,
            AiEngineClient aiEngineClient,
            AiFeatureGate aiFeatureGate,
            ObjectMapper objectMapper,
            @Autowired(required = false) UserServiceInterface userService) {
        this.pdfDocumentFactory = pdfDocumentFactory;
        this.pdfContentExtractor = pdfContentExtractor;
        this.aiEngineClient = aiEngineClient;
        this.aiFeatureGate = aiFeatureGate;
        this.objectMapper = objectMapper;
        this.userService = userService;
    }

    @PostMapping(
            value = "/extract-structured",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    @ToolIO(accepts = ToolFormat.PDF, produces = ToolFormat.JSON)
    @Operation(
            summary = "Extract structured JSON data from a PDF against a JSON Schema",
            description =
                    "Extracts page text from the PDF, sends it with the caller's JSON Schema"
                            + " (Draft 2020-12, root type object) to the AI engine and returns"
                            + " schema-validated items as application/json. scope=document"
                            + " (default) returns one item across all selected pages; scope=page"
                            + " returns one item per selected page. pageRange is an optional"
                            + " 1-based inclusive range such as 1-5. Invalid schemas, overlong"
                            + " instructions, or selections over the page/character limits are"
                            + " rejected before the engine is called.")
    public ResponseEntity<String> extractStructured(
            @Parameter(description = "The PDF document to extract data from", required = true)
                    @RequestParam("fileInput")
                    MultipartFile fileInput,
            @Parameter(
                            description =
                                    "JSON Schema (Draft 2020-12) object describing the data to"
                                            + " extract",
                            required = true)
                    @RequestParam("jsonSchema")
                    String jsonSchema,
            @Parameter(
                            description =
                                    "Optional 1-based inclusive page range: a single page (e.g."
                                            + " 3) or start-end (e.g. 1-5). Defaults to all"
                                            + " pages.")
                    @RequestParam(value = "pageRange", required = false)
                    String pageRange,
            @Parameter(description = "Optional extraction instructions, at most 2000 characters")
                    @RequestParam(value = "instructions", required = false)
                    String instructions,
            @Parameter(description = "Extraction scope: document (default) or page")
                    @RequestParam(value = "scope", defaultValue = "document")
                    String scope)
            throws IOException {
        aiFeatureGate.requireEnabled();
        AiToolInputValidator.validatePdfUpload(fileInput);

        ObjectNode schema = parseSchema(jsonSchema);
        String normalizedInstructions = normalizeInstructions(instructions);
        String normalizedScope = parseScope(scope);

        String fileName = safeFileName(fileInput.getOriginalFilename());
        String userId = userService != null ? userService.getCurrentUsername() : null;

        List<AiPageText> pages;
        PageRange engineRange;
        try (PDDocument document = pdfDocumentFactory.load(fileInput, true)) {
            int pageCount = document.getNumberOfPages();
            if (pageCount <= 0) {
                throw badRequest("PDF has no pages");
            }
            engineRange =
                    pageRange == null || pageRange.isBlank()
                            ? null
                            : parsePageRange(pageRange, pageCount);
            if (engineRange == null && pageCount > MAX_PAGES) {
                throw badRequest(
                        "PDF has "
                                + pageCount
                                + " pages, exceeding the maximum of "
                                + MAX_PAGES
                                + "; specify pageRange");
            }
            List<Integer> selected = selectedPageNumbers(pageCount, engineRange);
            pages = extractPages(document, selected);
        }

        ExtractEngineRequest requestBody =
                new ExtractEngineRequest(
                        fileName,
                        pages,
                        engineRange,
                        schema,
                        normalizedInstructions,
                        normalizedScope);
        String responseJson =
                aiEngineClient.post(
                        EXTRACT_ENDPOINT, objectMapper.writeValueAsString(requestBody), userId);
        log.debug("[extract-structured] extracted {} page(s) from {}", pages.size(), fileName);
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(responseJson);
    }

    private ObjectNode parseSchema(String jsonSchema) {
        if (jsonSchema == null || jsonSchema.isBlank()) {
            throw badRequest("jsonSchema is required");
        }
        if (jsonSchema.length() > MAX_SCHEMA_CHARS) {
            throw badRequest("jsonSchema must be at most " + MAX_SCHEMA_CHARS + " characters");
        }
        JsonNode node;
        try {
            node = objectMapper.readTree(jsonSchema);
        } catch (JacksonException e) {
            throw badRequest("jsonSchema must be valid JSON");
        }
        if (!(node instanceof ObjectNode object)) {
            throw badRequest("jsonSchema must be a JSON object");
        }
        return object;
    }

    private static String normalizeInstructions(String instructions) {
        if (instructions == null) {
            return null;
        }
        if (instructions.length() > MAX_INSTRUCTIONS_CHARS) {
            throw badRequest(
                    "instructions must be at most " + MAX_INSTRUCTIONS_CHARS + " characters");
        }
        return instructions.isBlank() ? null : instructions.strip();
    }

    private static String parseScope(String scope) {
        if (scope == null || scope.isBlank()) {
            return "document";
        }
        String normalized = scope.strip();
        if (!normalized.equals("document") && !normalized.equals("page")) {
            throw badRequest("scope must be 'document' or 'page'");
        }
        return normalized;
    }

    private static PageRange parsePageRange(String pageRange, int pageCount) {
        Matcher matcher = PAGE_RANGE_PATTERN.matcher(pageRange.strip());
        if (!matcher.matches()) {
            throw badRequest(
                    "pageRange must be a 1-based page number or start-end range, e.g. 1-5");
        }
        int start;
        int end;
        try {
            start = Integer.parseInt(matcher.group(1));
            end = matcher.group(2) == null ? start : Integer.parseInt(matcher.group(2));
        } catch (NumberFormatException e) {
            throw badRequest("pageRange is out of range");
        }
        if (start < 1 || end < start || end > pageCount) {
            throw badRequest("pageRange must satisfy 1 <= start <= end <= " + pageCount);
        }
        if (end - start + 1 > MAX_PAGES) {
            throw badRequest("pageRange selects more than " + MAX_PAGES + " pages");
        }
        return new PageRange(start, end);
    }

    private static List<Integer> selectedPageNumbers(int pageCount, PageRange range) {
        int start = range == null ? 1 : range.start();
        int end = range == null ? pageCount : range.end();
        List<Integer> pages = new ArrayList<>(end - start + 1);
        for (int page = start; page <= end; page++) {
            pages.add(page);
        }
        return pages;
    }

    private List<AiPageText> extractPages(PDDocument document, List<Integer> pageNumbers)
            throws IOException {
        List<AiPageText> pages = new ArrayList<>(pageNumbers.size());
        int totalCharacters = 0;
        for (int pageNumber : pageNumbers) {
            String extracted = pdfContentExtractor.extractPageTextRaw(document, pageNumber);
            String pageText = extracted == null ? "" : extracted;
            totalCharacters += pageText.length();
            if (totalCharacters > MAX_CHARACTERS) {
                throw badRequest(
                        "Selected pages contain more than "
                                + MAX_CHARACTERS
                                + " characters of text");
            }
            pages.add(new AiPageText(pageNumber, pageText));
        }
        return pages;
    }

    private static ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static String safeFileName(String originalFilename) {
        String name = Filenames.toSimpleFileName(originalFilename);
        return (name == null || name.isBlank()) ? "document.pdf" : name;
    }

    private record PageRange(int start, int end) {}

    private record ExtractEngineRequest(
            String fileName,
            List<AiPageText> pages,
            PageRange pageRange,
            ObjectNode jsonSchema,
            String instructions,
            String scope) {}
}
