package stirling.software.proprietary.controller.api;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import io.github.pixee.security.Filenames;

import jakarta.enterprise.inject.Instance;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.common.util.Beans;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.classification.ClassificationLabelProvider;
import stirling.software.proprietary.classification.model.ClassificationLabel;
import stirling.software.proprietary.model.api.ai.AiPageText;
import stirling.software.proprietary.service.AiEngineClient;
import stirling.software.proprietary.service.AiFeatureGate;
import stirling.software.proprietary.service.AiToolResponseHeaders;
import stirling.software.proprietary.service.PdfContentExtractor;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Dispatchable tool that classifies a PDF and writes the result into its metadata.
 *
 * <p>Runs as a Classification-policy pipeline step: it reads a bounded page window, asks the AI
 * engine to classify the document against the built-in label set, and stores the engine's JSON
 * answer — minus the transport-only {@code outcome} field — in the custom Info-dictionary key
 * {@link PdfMetadataService#CLASSIFICATION_KEY}. Returns the labelled PDF.
 *
 * <p>Published in the API spec rather than hidden, so the tool-model generator emits it and a
 * pipeline can name it as a step like any other tool. Classification is a thing a pipeline does,
 * not a thing only the Classification policy may do.
 */
@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/ai/tools")
@Tag(name = "AI Tools", description = "Dispatchable AI-backed tools.")
public class ClassifyLabelController {

    /** Pages read from each end of the document — mirrors the engine's window. */
    private static final int WINDOW_PAGES = 2;

    private static final String CLASSIFY_ENDPOINT = "/api/v1/documents/classify";

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;
    private final PdfContentExtractor pdfContentExtractor;
    private final PdfMetadataService pdfMetadataService;
    private final AiEngineClient aiEngineClient;
    private final AiFeatureGate aiFeatureGate;
    private final ObjectMapper objectMapper;
    private final UserServiceInterface userService;

    /**
     * The fixed, built-in vocabulary shared by everyone — see {@link ClassificationLabelProvider}.
     */
    private final ClassificationLabelProvider labelProvider;

    public ClassifyLabelController(
            CustomPDFDocumentFactory pdfDocumentFactory,
            TempFileManager tempFileManager,
            PdfContentExtractor pdfContentExtractor,
            PdfMetadataService pdfMetadataService,
            AiEngineClient aiEngineClient,
            AiFeatureGate aiFeatureGate,
            ObjectMapper objectMapper,
            ClassificationLabelProvider labelProvider,
            Instance<UserServiceInterface> userService) {
        this.pdfDocumentFactory = pdfDocumentFactory;
        this.tempFileManager = tempFileManager;
        this.pdfContentExtractor = pdfContentExtractor;
        this.pdfMetadataService = pdfMetadataService;
        this.aiEngineClient = aiEngineClient;
        this.aiFeatureGate = aiFeatureGate;
        this.objectMapper = objectMapper;
        this.labelProvider = labelProvider;
        this.userService = Beans.getIfAvailable(userService);
    }

    @POST
    @Path("/classify-and-label")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    // PDF in, the same PDF out with a verdict on it, so a chain can be checked across this step.
    @ToolIO(accepts = ToolFormat.PDF, produces = ToolFormat.PDF)
    @Operation(
            summary =
                    "Classify a PDF (invoice, receipt, contract...), store the labels in its"
                            + " metadata and return them",
            description =
                    "Reads the first two and last two pages, classifies the document via the AI"
                            + " engine against the built-in label set, and stores the result in"
                            + " the StirlingPDFClassification metadata field. The label ids are"
                            + " also returned in the X-Stirling-Tool-Report header, e.g."
                            + " {\"labels\":[\"invoice\"]}. A document that already carries a"
                            + " verdict is passed through untouched unless reclassify=true; its"
                            + " stored labels are reported with alreadyClassified=true.")
    public ResponseEntity<Resource> classifyAndLabel(
            @NotNull @RestForm("fileInput") FileUpload fileInputUpload,
            @RestForm @DefaultValue("false") boolean reclassify)
            throws IOException {
        MultipartFile fileInput = MultipartFiles.of(fileInputUpload);
        aiFeatureGate.requireClassify();
        try (PDDocument document = pdfDocumentFactory.load(fileInput, true)) {
            String fileName = safeFileName(fileInput.getOriginalFilename());

            if (!reclassify && isClassified(document)) {
                // Classifying twice costs a second engine call and charges for it, and a document
                // that already carries a verdict has nothing new to learn. A pipeline can run this
                // step over a mixed batch without paying for the ones already done.
                log.debug("[classify-and-label] {} already classified; passing through", fileName);
                String report = storedVerdictReport(document);
                return withReport(
                        WebResponseUtils.pdfDocToWebResponse(document, fileName, tempFileManager),
                        report);
            }

            List<EngineLabel> allowed = resolveAllowedLabels();
            if (allowed.isEmpty()) {
                // No vocabulary to classify against: pass the file through unlabelled rather than
                // ask the engine to classify against nothing.
                log.debug("[classify-and-label] {} has no labels; skipping", fileName);
                return WebResponseUtils.pdfDocToWebResponse(document, fileName, tempFileManager);
            }

            List<AiPageText> pages = extractWindow(document);
            String requestBody =
                    objectMapper.writeValueAsString(
                            new ClassifyEngineRequest(fileName, pages, allowed));

            String userId = userService != null ? userService.getCurrentUsername() : null;
            String responseJson = aiEngineClient.post(CLASSIFY_ENDPOINT, requestBody, userId);

            String verdict = toMetadataValue(responseJson);
            pdfMetadataService.setClassificationMetadata(document, verdict);
            log.debug("[classify-and-label] labelled {} ({} window pages)", fileName, pages.size());

            return withReport(
                    WebResponseUtils.pdfDocToWebResponse(document, fileName, tempFileManager),
                    verdict);
        }
    }

    /**
     * Whether a verdict is already on the document.
     *
     * <p>This only reads back what a previous run of this step wrote. It is not a statement that
     * the verdict is trustworthy: the key is ordinary PDF metadata that whoever supplied the file
     * can set. Skipping the engine on the strength of it is safe because the cost of being wrong is
     * a missing re-classification, not a wrong decision. Anything that makes a SECURITY decision
     * from this field - routing a document somewhere on the strength of its label, say - must
     * classify with {@code reclassify=true} rather than trust what arrived.
     */
    private static boolean isClassified(PDDocument document) {
        PDDocumentInformation info = document.getDocumentInformation();
        if (info == null) {
            return false;
        }
        String existing = info.getCustomMetadataValue(PdfMetadataService.CLASSIFICATION_KEY);
        return existing != null && !existing.isBlank();
    }

    /** Echoes only known label ids: the stored value is whatever metadata the file arrived with. */
    private String storedVerdictReport(PDDocument document) {
        Set<String> known =
                resolveAllowedLabels().stream().map(EngineLabel::id).collect(Collectors.toSet());
        ObjectNode report = objectMapper.createObjectNode();
        report.put("alreadyClassified", true);
        ArrayNode labels = report.putArray("labels");
        String stored =
                document.getDocumentInformation()
                        .getCustomMetadataValue(PdfMetadataService.CLASSIFICATION_KEY);
        try {
            for (JsonNode label : objectMapper.readTree(stored).path("labels")) {
                if (label.isTextual() && known.contains(label.asString())) {
                    labels.add(label.asString());
                }
            }
        } catch (JacksonException e) {
            log.debug("[classify-and-label] stored verdict is not JSON: {}", e.getMessage());
        }
        return objectMapper.writeValueAsString(report);
    }

    private static ResponseEntity<Resource> withReport(
            ResponseEntity<Resource> response, String report) {
        return ResponseEntity.status(response.getStatusCode())
                .headers(response.getHeaders())
                .header(AiToolResponseHeaders.TOOL_REPORT, report)
                .body(response.getBody());
    }

    private List<AiPageText> extractWindow(PDDocument document) throws IOException {
        List<AiPageText> pages = new ArrayList<>();
        for (int pageNumber : windowPageNumbers(document.getNumberOfPages(), WINDOW_PAGES)) {
            String text = pdfContentExtractor.extractPageTextRaw(document, pageNumber);
            if (text != null && !text.isBlank()) {
                pages.add(new AiPageText(pageNumber, text));
            }
        }
        return pages;
    }

    /** First and last {@code window} page numbers (1-based), de-duplicated and in order. */
    static List<Integer> windowPageNumbers(int pageCount, int window) {
        Set<Integer> numbers = new LinkedHashSet<>();
        for (int page = 1; page <= Math.min(window, pageCount); page++) {
            numbers.add(page);
        }
        for (int page = Math.max(1, pageCount - window + 1); page <= pageCount; page++) {
            numbers.add(page);
        }
        return new ArrayList<>(numbers);
    }

    /** Drop the transport-only {@code outcome} discriminator; keep the rest verbatim. */
    private String toMetadataValue(String engineResponseJson) {
        JsonNode node = objectMapper.readTree(engineResponseJson);
        if (node instanceof ObjectNode object) {
            object.remove("outcome");
        }
        return objectMapper.writeValueAsString(node);
    }

    private static String safeFileName(String originalFilename) {
        String name = Filenames.toSimpleFileName(originalFilename);
        return (name == null || name.isBlank()) ? "classified.pdf" : name;
    }

    /**
     * The built-in vocabulary as {@code {id, name}} pairs, de-duplicated by id. The engine shows
     * the model the names and returns the ids (icons are presentational and never sent). The engine
     * holds no default vocabulary of its own, so this bundled set is the only source.
     */
    private List<EngineLabel> resolveAllowedLabels() {
        Map<String, EngineLabel> byId = new LinkedHashMap<>();
        collectLabels(labelProvider.labels(), byId);
        return List.copyOf(byId.values());
    }

    private static void collectLabels(
            List<ClassificationLabel> labels, Map<String, EngineLabel> into) {
        for (ClassificationLabel label : labels) {
            if (label.id() == null
                    || label.id().isBlank()
                    || label.name() == null
                    || label.name().isBlank()) {
                continue;
            }
            into.putIfAbsent(label.id(), new EngineLabel(label.id(), label.name()));
        }
    }

    /** One allowed label sent to the engine: stable id + the name the model reasons over. */
    private record EngineLabel(String id, String name) {}

    /** Request body for the engine's {@code /api/v1/documents/classify} endpoint. */
    private record ClassifyEngineRequest(
            String fileName, List<AiPageText> pages, List<EngineLabel> labels) {}
}
