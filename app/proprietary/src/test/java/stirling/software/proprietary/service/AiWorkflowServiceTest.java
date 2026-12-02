package stirling.software.proprietary.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.util.MultiValueMap;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.FileStorage;
import stirling.software.common.service.FileStorage.StoredFile;
import stirling.software.common.service.InternalApiClient;
import stirling.software.common.service.InternalApiTimeoutException;
import stirling.software.common.service.ToolMetadataService;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.proprietary.model.api.ai.AiUiAction;
import stirling.software.proprietary.model.api.ai.AiWorkbenchFile;
import stirling.software.proprietary.model.api.ai.AiWorkbenchState;
import stirling.software.proprietary.model.api.ai.AiWorkflowFileInput;
import stirling.software.proprietary.model.api.ai.AiWorkflowOutcome;
import stirling.software.proprietary.model.api.ai.AiWorkflowRequest;
import stirling.software.proprietary.model.api.ai.AiWorkflowResponse;
import stirling.software.proprietary.policy.engine.PolicyExecutor;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Smoke tests for {@link AiWorkflowService}. Covers the TOOL_CALL and PLAN execution paths,
 * ZIP-response unpacking (split endpoints), multi-input dispatch (merge endpoints), and the 1:1
 * input-to-output filename preservation rule.
 *
 * <p>External collaborators (engine client, internal API client, tool metadata, file storage) are
 * mocked. {@link TempFileManager} is constructed with a real in-test registry so the service's
 * temp-file handling exercises real code.
 */
@ExtendWith(MockitoExtension.class)
class AiWorkflowServiceTest {

    private static final String ROTATE_ENDPOINT = "/api/v1/general/rotate-pdf";
    private static final String SPLIT_ENDPOINT = "/api/v1/general/split-pages";
    private static final String MERGE_ENDPOINT = "/api/v1/general/merge-pdfs";
    private static final String COMPRESS_ENDPOINT = "/api/v1/misc/compress-pdf";
    private static final String MARKDOWN_ENDPOINT = "/api/v1/convert/pdf/markdown";

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private AiEngineClient aiEngineClient;
    @Mock private PdfContentExtractor pdfContentExtractor;
    @Mock private InternalApiClient internalApiClient;
    @Mock private FileStorage fileStorage;
    @Mock private ToolMetadataService toolMetadataService;
    @Mock private FileIdStrategy fileIdStrategy;
    @Mock private AiEngineEndpointResolver endpointResolver;

    @TempDir Path tempDir;

    private TempFileManager tempFileManager;
    private ObjectMapper objectMapper;
    private AiWorkflowService service;

    @BeforeEach
    void setUp() throws IOException {
        ApplicationProperties props = new ApplicationProperties();
        props.getSystem().getTempFileManagement().setBaseTmpDir(tempDir.toString());
        props.getSystem().getTempFileManagement().setPrefix("ai-test-");
        tempFileManager = new TempFileManager(new TempFileRegistry(), props);
        objectMapper = JsonMapper.builder().build();

        // Mock strategy yields the filename as id so each MockMultipartFile in a test gets a
        // distinct collection key. Real strategy (ByteHashFileIdStrategy) hashes bytes.
        lenient()
                .when(fileIdStrategy.idFor(any(MultipartFile.class)))
                .thenAnswer(inv -> ((MultipartFile) inv.getArgument(0)).getOriginalFilename());

        PolicyExecutor policyExecutor =
                new PolicyExecutor(
                        internalApiClient,
                        toolMetadataService,
                        tempFileManager,
                        objectMapper,
                        new ApplicationProperties());
        service =
                new AiWorkflowService(
                        pdfDocumentFactory,
                        aiEngineClient,
                        pdfContentExtractor,
                        objectMapper,
                        fileStorage,
                        tempFileManager,
                        fileIdStrategy,
                        endpointResolver,
                        policyExecutor,
                        null,
                        new ApplicationProperties());
        when(endpointResolver.getEnabledEndpointUrls()).thenReturn(List.of());
    }

    @Test
    void toolCallSingleFilePreservesInputFilename() throws IOException {
        MockMultipartFile input = pdf("input.pdf", "original-pdf-bytes");
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{"angle":90},"rationale":"Rotating"}
                """
                        .formatted(ROTATE_ENDPOINT));
        when(toolMetadataService.isMultiInput(ROTATE_ENDPOINT)).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(ROTATE_ENDPOINT)).thenReturn(false);
        stubEndpoint(ROTATE_ENDPOINT, pdfResource("rotated-bytes", "rotated.pdf"));
        AtomicInteger ids = stubFileStorage();

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "rotate 90"));

        assertEquals(AiWorkflowOutcome.COMPLETED, result.getOutcome());
        assertEquals(1, result.getResultFiles().size());
        // 1:1 mapping — the single output should inherit the single input's filename.
        assertEquals("input.pdf", result.getResultFiles().get(0).getFileName());
        assertEquals("file-1", result.getResultFiles().get(0).getFileId());
        assertEquals(1, ids.get());
        verify(internalApiClient, times(1)).post(eq(ROTATE_ENDPOINT), any());
    }

    @Test
    void toolCallDeletesItsCopiesOfTheInputs() throws IOException {
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{"angle":90},"rationale":"Rotating"}
                """
                        .formatted(ROTATE_ENDPOINT));
        when(toolMetadataService.isMultiInput(ROTATE_ENDPOINT)).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(ROTATE_ENDPOINT)).thenReturn(false);
        stubEndpoint(ROTATE_ENDPOINT, pdfResource("rotated-bytes", "rotated.pdf"));
        stubFileStorage();

        service.orchestrate(requestFor(pdf("input.pdf", "original-pdf-bytes"), "rotate 90"));

        try (Stream<Path> left = Files.list(tempDir)) {
            assertTrue(left.noneMatch(path -> path.toString().endsWith("ai-workflow")));
        }
    }

    @Test
    void toolCallZipResponseUnpacksIntoMultipleResults() throws IOException {
        MockMultipartFile input = pdf("doc.pdf", "original");
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{},"rationale":"Splitting"}
                """
                        .formatted(SPLIT_ENDPOINT));
        when(toolMetadataService.isMultiInput(SPLIT_ENDPOINT)).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(SPLIT_ENDPOINT)).thenReturn(true);
        stubEndpoint(
                SPLIT_ENDPOINT,
                zipResource(
                        "doc.zip",
                        List.of(
                                new ZipEntryBytes("page-1.pdf", "page-one"),
                                new ZipEntryBytes("page-2.pdf", "page-two"),
                                new ZipEntryBytes("page-3.pdf", "page-three"))));
        stubFileStorage();

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "split"));

        assertEquals(AiWorkflowOutcome.COMPLETED, result.getOutcome());
        assertEquals(3, result.getResultFiles().size());
        // Input count (1) != output count (3) so the per-entry filename is kept.
        assertEquals("page-1.pdf", result.getResultFiles().get(0).getFileName());
        assertEquals("page-2.pdf", result.getResultFiles().get(1).getFileName());
        assertEquals("page-3.pdf", result.getResultFiles().get(2).getFileName());
    }

    @Test
    void multiInputEndpointIsCalledOnceWithAllFiles() throws IOException {
        MockMultipartFile a = pdf("a.pdf", "a-bytes");
        MockMultipartFile b = pdf("b.pdf", "b-bytes");
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{},"rationale":"Merging"}
                """
                        .formatted(MERGE_ENDPOINT));
        when(toolMetadataService.isMultiInput(MERGE_ENDPOINT)).thenReturn(true);
        when(toolMetadataService.shouldUnpackZipResponse(MERGE_ENDPOINT)).thenReturn(false);
        stubEndpoint(MERGE_ENDPOINT, pdfResource("merged-bytes", "merged.pdf"));
        stubFileStorage();

        AiWorkflowResponse result =
                service.orchestrate(requestFor(new MockMultipartFile[] {a, b}, "merge these"));

        assertEquals(AiWorkflowOutcome.COMPLETED, result.getOutcome());
        assertEquals(1, result.getResultFiles().size());
        // Two inputs but only one output → filename is not preserved from either input.
        assertEquals("merged.pdf", result.getResultFiles().get(0).getFileName());
        verify(internalApiClient, times(1)).post(eq(MERGE_ENDPOINT), any());
    }

    @Test
    void singleInputEndpointIsCalledOncePerFile() throws IOException {
        MockMultipartFile a = pdf("a.pdf", "a-bytes");
        MockMultipartFile b = pdf("b.pdf", "b-bytes");
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{"angle":90},"rationale":"Rotating"}
                """
                        .formatted(ROTATE_ENDPOINT));
        when(toolMetadataService.isMultiInput(ROTATE_ENDPOINT)).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(ROTATE_ENDPOINT)).thenReturn(false);
        stubEndpoint(ROTATE_ENDPOINT, pdfResource("rotated", "rotated.pdf"));
        stubFileStorage();

        AiWorkflowResponse result =
                service.orchestrate(requestFor(new MockMultipartFile[] {a, b}, "rotate both"));

        assertEquals(AiWorkflowOutcome.COMPLETED, result.getOutcome());
        assertEquals(2, result.getResultFiles().size());
        // Per-file loop dispatches one call per input file.
        verify(internalApiClient, times(2)).post(eq(ROTATE_ENDPOINT), any());
        // 1:1 mapping preserves each input's filename.
        assertEquals("a.pdf", result.getResultFiles().get(0).getFileName());
        assertEquals("b.pdf", result.getResultFiles().get(1).getFileName());
        // Each output points back at the input it came from so the client versions it in place.
        assertEquals(0, result.getResultFiles().get(0).getSourceIndex());
        assertEquals(1, result.getResultFiles().get(1).getSourceIndex());
    }

    @Test
    void mergeOutputHasNoSourceIndex() throws IOException {
        MockMultipartFile a = pdf("a.pdf", "a-bytes");
        MockMultipartFile b = pdf("b.pdf", "b-bytes");
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{},"rationale":"Merging"}
                """
                        .formatted(MERGE_ENDPOINT));
        when(toolMetadataService.isMultiInput(MERGE_ENDPOINT)).thenReturn(true);
        when(toolMetadataService.shouldUnpackZipResponse(MERGE_ENDPOINT)).thenReturn(false);
        stubEndpoint(MERGE_ENDPOINT, pdfResource("merged-bytes", "merged.pdf"));
        stubFileStorage();

        AiWorkflowResponse result =
                service.orchestrate(requestFor(new MockMultipartFile[] {a, b}, "merge these"));

        // A merge draws on several inputs, so there is no single source to version in place.
        assertNull(result.getResultFiles().get(0).getSourceIndex());
    }

    @Test
    void splitOutputsHaveNoSourceIndex() throws IOException {
        MockMultipartFile input = pdf("doc.pdf", "original");
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{},"rationale":"Splitting"}
                """
                        .formatted(SPLIT_ENDPOINT));
        when(toolMetadataService.isMultiInput(SPLIT_ENDPOINT)).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(SPLIT_ENDPOINT)).thenReturn(true);
        stubEndpoint(
                SPLIT_ENDPOINT,
                zipResource(
                        "doc.zip",
                        List.of(
                                new ZipEntryBytes("page-1.pdf", "page-one"),
                                new ZipEntryBytes("page-2.pdf", "page-two"))));
        stubFileStorage();

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "split"));

        // One input fanned out to many outputs, so none is a clean 1:1 version — the client adds
        // them as fresh files and leaves the original in place.
        assertNull(result.getResultFiles().get(0).getSourceIndex());
        assertNull(result.getResultFiles().get(1).getSourceIndex());
    }

    @Test
    void planExecutesStepsSequentially() throws IOException {
        MockMultipartFile input = pdf("input.pdf", "bytes");
        stubOrchestrator(
                """
                {
                  "outcome":"plan",
                  "summary":"Rotate then compress",
                  "steps":[
                    {"tool":"%s","parameters":{"angle":90}},
                    {"tool":"%s","parameters":{}}
                  ]
                }
                """
                        .formatted(ROTATE_ENDPOINT, COMPRESS_ENDPOINT));
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        stubEndpoint(ROTATE_ENDPOINT, pdfResource("rotated", "rotated.pdf"));
        stubEndpoint(COMPRESS_ENDPOINT, pdfResource("compressed", "compressed.pdf"));
        stubFileStorage();

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "rotate and compress"));

        assertEquals(AiWorkflowOutcome.COMPLETED, result.getOutcome());
        assertEquals(1, result.getResultFiles().size());
        // 1:1 input → output mapping at the plan level preserves the input's filename.
        assertEquals("input.pdf", result.getResultFiles().get(0).getFileName());
        verify(internalApiClient, times(1)).post(eq(ROTATE_ENDPOINT), any());
        verify(internalApiClient, times(1)).post(eq(COMPRESS_ENDPOINT), any());
    }

    @Test
    void parameterListOfStructuredObjectsIsJsonEncodedAsSingleField() throws IOException {
        // Endpoints like /security/redact bind a List<StructuredObject> from a single JSON form
        // field via a property editor. The plan executor must pre-serialize such lists rather
        // than splitting them into repeated form fields.
        String redactEndpoint = "/api/v1/security/redact";
        MockMultipartFile input = pdf("input.pdf", "bytes");
        stubOrchestrator(
                """
                {
                  "outcome":"plan",
                  "summary":"Redact areas",
                  "steps":[
                    {"tool":"%s","parameters":{
                      "redactions":[{"page":1,"x":10,"y":20,"width":100,"height":50},{"page":2,"x":5,"y":15,"width":80,"height":30}],
                      "convertPDFToImage":false
                    }}
                  ]
                }
                """
                        .formatted(redactEndpoint));
        when(toolMetadataService.isMultiInput(redactEndpoint)).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(redactEndpoint)).thenReturn(false);
        stubEndpoint(redactEndpoint, pdfResource("edited", "edited.pdf"));
        stubFileStorage();

        service.orchestrate(requestFor(input, "redact areas"));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<MultiValueMap<String, Object>> bodyCaptor =
                ArgumentCaptor.forClass(MultiValueMap.class);
        verify(internalApiClient).post(eq(redactEndpoint), bodyCaptor.capture());
        MultiValueMap<String, Object> body = bodyCaptor.getValue();

        // The structured-list field must be serialized as ONE JSON-string entry, not multiple
        // entries.
        List<Object> redactionsValues = body.get("redactions");
        assertNotNull(redactionsValues);
        assertEquals(1, redactionsValues.size());
        assertEquals(
                "[{\"page\":1,\"x\":10,\"y\":20,\"width\":100,\"height\":50},{\"page\":2,\"x\":5,\"y\":15,\"width\":80,\"height\":30}]",
                redactionsValues.get(0));

        // Primitive fields keep the original behavior (single value, not JSON-wrapped).
        List<Object> convertPDFToImage = body.get("convertPDFToImage");
        assertNotNull(convertPDFToImage);
        assertEquals(1, convertPDFToImage.size());
        assertEquals(false, convertPDFToImage.get(0));
    }

    @Test
    void parameterListOfPrimitivesIsSentAsRepeatedFormFields() throws IOException {
        // Endpoints like /misc/ocr-pdf bind List<String> via Spring's repeated-form-field
        // convention. The executor must preserve that behavior for primitive lists.
        String ocrEndpoint = "/api/v1/misc/ocr-pdf";
        MockMultipartFile input = pdf("input.pdf", "bytes");
        stubOrchestrator(
                """
                {
                  "outcome":"plan",
                  "summary":"OCR the document",
                  "steps":[
                    {"tool":"%s","parameters":{"languages":["eng","fra","deu"]}}
                  ]
                }
                """
                        .formatted(ocrEndpoint));
        when(toolMetadataService.isMultiInput(ocrEndpoint)).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(ocrEndpoint)).thenReturn(false);
        stubEndpoint(ocrEndpoint, pdfResource("ocred", "ocred.pdf"));
        stubFileStorage();

        service.orchestrate(requestFor(input, "ocr"));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<MultiValueMap<String, Object>> bodyCaptor =
                ArgumentCaptor.forClass(MultiValueMap.class);
        verify(internalApiClient).post(eq(ocrEndpoint), bodyCaptor.capture());
        List<Object> languages = bodyCaptor.getValue().get("languages");
        assertNotNull(languages);
        assertEquals(List.of("eng", "fra", "deu"), languages);
    }

    @Test
    void toolTimeoutSurfacesAsCannotContinueWithFriendlyMessage() throws IOException {
        // When an internal tool hangs, InternalApiClient throws InternalApiTimeoutException after
        // its read timeout fires. The workflow must convert that into a clean CANNOT_CONTINUE
        // outcome so the user sees an actionable message rather than the request hanging forever.
        MockMultipartFile input = pdf("input.pdf", "bytes");
        stubOrchestrator(
                """
                {"outcome":"tool_call","tool":"%s","parameters":{"angle":90},"rationale":"Rotating"}
                """
                        .formatted(ROTATE_ENDPOINT));
        when(toolMetadataService.isMultiInput(ROTATE_ENDPOINT)).thenReturn(false);
        when(internalApiClient.post(eq(ROTATE_ENDPOINT), any()))
                .thenThrow(
                        new InternalApiTimeoutException(
                                ROTATE_ENDPOINT,
                                java.time.Duration.ofSeconds(300),
                                new java.io.IOException("Read timed out")));

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "rotate"));

        assertEquals(AiWorkflowOutcome.CANNOT_CONTINUE, result.getOutcome());
        assertNotNull(result.getReason());
        assertTrue(
                result.getReason().contains(ROTATE_ENDPOINT),
                "reason should mention the failing tool path: " + result.getReason());
        assertTrue(
                result.getReason().contains("300"),
                "reason should mention the timeout duration: " + result.getReason());
        verify(internalApiClient, times(1)).post(eq(ROTATE_ENDPOINT), any());
    }

    @Test
    void planTimeoutOnLaterStepStillSurfacesCleanly() throws IOException {
        // Multi-step plans must also handle a hung tool gracefully (no partial leaks) and the
        // failure message must identify which step failed so the user can iterate.
        MockMultipartFile input = pdf("input.pdf", "bytes");
        stubOrchestrator(
                """
                {
                  "outcome":"plan",
                  "summary":"Rotate then compress",
                  "steps":[
                    {"tool":"%s","parameters":{"angle":90}},
                    {"tool":"%s","parameters":{}}
                  ]
                }
                """
                        .formatted(ROTATE_ENDPOINT, COMPRESS_ENDPOINT));
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        stubEndpoint(ROTATE_ENDPOINT, pdfResource("rotated", "rotated.pdf"));
        // No fileStorage stub here: the second step times out before any output reaches storage.
        when(internalApiClient.post(eq(COMPRESS_ENDPOINT), any()))
                .thenThrow(
                        new InternalApiTimeoutException(
                                COMPRESS_ENDPOINT,
                                java.time.Duration.ofSeconds(300),
                                new java.io.IOException("Read timed out")));

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "rotate then compress"));

        assertEquals(AiWorkflowOutcome.CANNOT_CONTINUE, result.getOutcome());
        assertTrue(result.getReason().contains(COMPRESS_ENDPOINT));
        // The first step actually executed; the failure happened on the second.
        verify(internalApiClient, times(1)).post(eq(ROTATE_ENDPOINT), any());
        verify(internalApiClient, times(1)).post(eq(COMPRESS_ENDPOINT), any());
    }

    @Test
    void uiActionsPassThroughUntouchedAndTheWorkbenchReachesTheEngine() throws IOException {
        MockMultipartFile input = pdf("invoice.pdf", "bytes");
        stubOrchestrator(
                """
                {
                  "outcome":"ui_actions",
                  "message":"Opened Compress on invoice.pdf.",
                  "actions":[{
                    "type":"open_tool",
                    "operation":"/api/v1/misc/compress-pdf",
                    "fileIds":["f-invoice"],
                    "parameters":{"expectedOutputSize":"10MB"}
                  }]
                }
                """);
        AiWorkbenchFile file = new AiWorkbenchFile();
        file.setId("f-invoice");
        file.setName("invoice.pdf");
        file.setSelected(true);
        AiWorkbenchState workbench = new AiWorkbenchState();
        workbench.setView("viewer");
        workbench.setFiles(List.of(file));
        AiWorkflowRequest request = requestFor(input, "open compress for this");
        request.setWorkbench(workbench);

        AiWorkflowResponse result = service.orchestrate(request);

        assertEquals(AiWorkflowOutcome.UI_ACTIONS, result.getOutcome());
        assertEquals("Opened Compress on invoice.pdf.", result.getMessage());
        AiUiAction action = result.getActions().get(0);
        assertEquals("open_tool", action.getType());
        assertEquals(List.of("f-invoice"), action.getFileIds());
        assertEquals("10MB", action.getParameters().get("expectedOutputSize"));
        verify(internalApiClient, never()).post(anyString(), any());

        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(aiEngineClient)
                .streamPost(
                        eq("/api/v1/orchestrator"), body.capture(), nullable(String.class), any());
        JsonNode sentWorkbench = objectMapper.readTree(body.getValue()).path("workbench");
        assertEquals("viewer", sentWorkbench.path("view").asString());
        assertEquals("f-invoice", sentWorkbench.path("files").get(0).path("id").asString());
        assertTrue(sentWorkbench.path("files").get(0).path("selected").asBoolean());
    }

    @Test
    void generateFileStoresContentDirectlyWithoutToolCall() throws IOException {
        MockMultipartFile input = pdf("report.pdf", "bytes");
        stubOrchestrator(
                """
                {
                  "outcome":"generate_file",
                  "content":"# Hello\\n\\nWorld",
                  "filename":"report-reconstruction.md",
                  "summary":"Reconstructed the document as a Markdown file."
                }
                """);
        AtomicInteger ids = stubFileStorage();

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "convert to markdown"));

        assertEquals(AiWorkflowOutcome.COMPLETED, result.getOutcome());
        assertEquals(1, result.getResultFiles().size());
        assertEquals("report-reconstruction.md", result.getResultFiles().get(0).getFileName());
        assertEquals("file-1", result.getResultFiles().get(0).getFileId());
        assertEquals(1, ids.get());
        // No tool endpoint should be called — content goes directly to file storage.
        verify(internalApiClient, never()).post(anyString(), any());
    }

    @Test
    void planWithMarkdownStepReturnsMdFile() throws IOException {
        // PDF→Markdown is a normal tool the edit agent emits as a plan step (no bespoke
        // outcome); the plan executor runs the converter and returns the .md file.
        MockMultipartFile input = pdf("multi-column-test_lorem.pdf", "pdf-bytes");
        stubOrchestrator(
                """
                {
                  "outcome":"plan",
                  "summary":"Convert to Markdown",
                  "steps":[{"tool":"%s","parameters":{}}]
                }
                """
                        .formatted(MARKDOWN_ENDPOINT));
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        stubEndpoint(MARKDOWN_ENDPOINT, pdfResource("# Title", "multi-column-test_lorem.md"));
        stubFileStorage();

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "convert to markdown"));

        assertEquals(AiWorkflowOutcome.COMPLETED, result.getOutcome());
        assertEquals(1, result.getResultFiles().size());
        // Extension changes (pdf -> md), so the converter's response filename wins.
        assertEquals("multi-column-test_lorem.md", result.getResultFiles().get(0).getFileName());
        verify(internalApiClient, times(1)).post(eq(MARKDOWN_ENDPOINT), any());
    }

    @Test
    void toolCallWithoutEndpointFallsBackToCannotContinue() throws IOException {
        MockMultipartFile input = pdf("input.pdf", "bytes");
        stubOrchestrator("{\"outcome\":\"tool_call\",\"parameters\":{}}");

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "do something"));

        assertEquals(AiWorkflowOutcome.CANNOT_CONTINUE, result.getOutcome());
        assertNotNull(result.getReason());
        verify(internalApiClient, never()).post(anyString(), any());
    }

    @Test
    void needIngestExtractsPageTextAndPostsThenRetries() throws IOException {
        MockMultipartFile input = pdf("report.pdf", "bytes");
        when(fileIdStrategy.idFor(any())).thenReturn("report-id");

        PDDocument document = new PDDocument();
        document.addPage(new PDPage());
        document.addPage(new PDPage());
        when(pdfDocumentFactory.load(any(MultipartFile.class), anyBoolean())).thenReturn(document);
        when(pdfContentExtractor.extractPageTextRaw(eq(document), anyInt()))
                .thenReturn("page content");

        int[] orchestratorCalls = {0};
        doAnswer(
                        inv -> {
                            orchestratorCalls[0]++;
                            String responseJson;
                            if (orchestratorCalls[0] == 1) {
                                responseJson =
                                        """
                                        {
                                          "outcome":"need_ingest",
                                          "resumeWith":"pdf_question",
                                          "reason":"ingest first",
                                          "filesToIngest":[{"id":"report-id","name":"report.pdf"}],
                                          "contentTypes":["page_text"]
                                        }
                                        """;
                            } else {
                                responseJson =
                                        """
                                        {"outcome":"answer","answer":"done","evidence":[]}
                                        """;
                            }
                            Consumer<String> consumer = inv.getArgument(3);
                            consumer.accept(wrapAsResultEvent(responseJson));
                            return null;
                        })
                .when(aiEngineClient)
                .streamPost(eq("/api/v1/orchestrator"), anyString(), nullable(String.class), any());

        AiWorkflowResponse result = service.orchestrate(requestFor(input, "summarise this"));

        assertEquals(AiWorkflowOutcome.ANSWER, result.getOutcome());
        verify(aiEngineClient, times(1))
                .postLongRunning(eq("/api/v1/documents"), anyString(), nullable(String.class));
        verify(aiEngineClient, times(2))
                .streamPost(eq("/api/v1/orchestrator"), anyString(), nullable(String.class), any());
    }

    // --- helpers ---

    private void stubOrchestrator(String responseJson) throws IOException {
        doAnswer(
                        inv -> {
                            Consumer<String> consumer = inv.getArgument(3);
                            consumer.accept(wrapAsResultEvent(responseJson));
                            return null;
                        })
                .when(aiEngineClient)
                .streamPost(eq("/api/v1/orchestrator"), anyString(), nullable(String.class), any());
    }

    /**
     * Wrap a unary orchestrator response JSON as the NDJSON "result" event the streaming endpoint
     * emits, so existing tests can keep their per-outcome JSON literals.
     */
    private String wrapAsResultEvent(String responseJson) throws IOException {
        return objectMapper
                .createObjectNode()
                .put("event", "result")
                .set("response", objectMapper.readTree(responseJson))
                .toString();
    }

    private void stubEndpoint(String endpoint, Resource body) {
        when(internalApiClient.post(eq(endpoint), any(MultiValueMap.class)))
                .thenReturn(ResponseEntity.ok(body));
    }

    /**
     * Stub {@link FileStorage#storeInputStream} with sequential file IDs and an accurate byte
     * count. Returns the counter so tests can assert how many stores happened.
     */
    private AtomicInteger stubFileStorage() throws IOException {
        AtomicInteger counter = new AtomicInteger();
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenAnswer(
                        inv -> {
                            InputStream is = inv.getArgument(0);
                            long size = is.readAllBytes().length;
                            return new StoredFile("file-" + counter.incrementAndGet(), size);
                        });
        return counter;
    }

    private static MockMultipartFile pdf(String filename, String content) {
        return new MockMultipartFile("fileInput", filename, "application/pdf", content.getBytes());
    }

    private static AiWorkflowRequest requestFor(MockMultipartFile file, String message) {
        return requestFor(new MockMultipartFile[] {file}, message);
    }

    private static AiWorkflowRequest requestFor(MockMultipartFile[] files, String message) {
        AiWorkflowRequest request = new AiWorkflowRequest();
        List<AiWorkflowFileInput> inputs = new ArrayList<>();
        for (MockMultipartFile file : files) {
            AiWorkflowFileInput fileInput = new AiWorkflowFileInput();
            fileInput.setFileInput(file);
            inputs.add(fileInput);
        }
        request.setFileInputs(inputs);
        request.setUserMessage(message);
        return request;
    }

    private static ByteArrayResource pdfResource(String content, String filename) {
        return new ByteArrayResource(content.getBytes()) {
            @Override
            public String getFilename() {
                return filename;
            }
        };
    }

    private static ByteArrayResource zipResource(String filename, List<ZipEntryBytes> entries)
            throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            for (ZipEntryBytes entry : entries) {
                zos.putNextEntry(new ZipEntry(entry.name()));
                zos.write(entry.bytes());
                zos.closeEntry();
            }
        }
        byte[] zipBytes = baos.toByteArray();
        return new ByteArrayResource(zipBytes) {
            @Override
            public String getFilename() {
                return filename;
            }

            @Override
            public InputStream getInputStream() {
                return new ByteArrayInputStream(zipBytes);
            }
        };
    }

    private record ZipEntryBytes(String name, byte[] bytes) {
        ZipEntryBytes(String name, String content) {
            this(name, content.getBytes());
        }
    }
}
