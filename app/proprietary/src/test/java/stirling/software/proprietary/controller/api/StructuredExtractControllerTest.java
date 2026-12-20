package stirling.software.proprietary.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.proprietary.service.AiEngineClient;
import stirling.software.proprietary.service.AiFeatureGate;
import stirling.software.proprietary.service.PdfContentExtractor;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
class StructuredExtractControllerTest {

    private static final String SCHEMA =
            "{\"type\":\"object\",\"properties\":{\"total\":{\"type\":\"number\"}},\"required\":[\"total\"]}";
    private static final String ENGINE_RESPONSE =
            "{\"items\":[{\"scope\":{\"kind\":\"document\"},\"extractedData\":{\"total\":42.5},"
                    + "\"validationStatus\":\"passed\",\"errors\":[]}]}";

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private PdfContentExtractor pdfContentExtractor;
    @Mock private AiEngineClient aiEngineClient;
    @Mock private AiFeatureGate aiFeatureGate;

    private final ObjectMapper objectMapper = JsonMapper.builder().build();
    private StructuredExtractController controller;

    @BeforeEach
    void setUp() {
        controller =
                new StructuredExtractController(
                        pdfDocumentFactory,
                        pdfContentExtractor,
                        aiEngineClient,
                        aiFeatureGate,
                        objectMapper,
                        null);
    }

    private static MultipartFile pdfFile() {
        return new MockMultipartFile(
                "fileInput",
                "invoice.pdf",
                MediaType.APPLICATION_PDF_VALUE,
                "%PDF-1.4\n%%EOF".getBytes(StandardCharsets.UTF_8));
    }

    private PDDocument stubDocument(int pageCount) throws IOException {
        PDDocument document = mock(PDDocument.class);
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(document);
        when(document.getNumberOfPages()).thenReturn(pageCount);
        return document;
    }

    private JsonNode sentBody() throws IOException {
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(aiEngineClient).post(eq("/api/v1/documents/extract"), body.capture(), isNull());
        return objectMapper.readTree(body.getValue());
    }

    @Test
    void extractsPagesAndPassesEngineResponseThrough() throws IOException {
        PDDocument document = stubDocument(2);
        when(pdfContentExtractor.extractPageTextRaw(document, 1)).thenReturn("Invoice INV-1");
        when(pdfContentExtractor.extractPageTextRaw(document, 2)).thenReturn("Total 42.50");
        when(aiEngineClient.post(eq("/api/v1/documents/extract"), anyString(), isNull()))
                .thenReturn(ENGINE_RESPONSE);

        ResponseEntity<String> response =
                controller.extractStructured(
                        pdfFile(), SCHEMA, null, "Extract the total", "document");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_JSON);
        assertThat(response.getBody()).isEqualTo(ENGINE_RESPONSE);

        JsonNode sent = sentBody();
        assertThat(sent.get("fileName").asText()).isEqualTo("invoice.pdf");
        assertThat(sent.get("scope").asText()).isEqualTo("document");
        assertThat(sent.get("instructions").asText()).isEqualTo("Extract the total");
        assertThat(sent.get("pageRange").isNull()).isTrue();
        assertThat(sent.get("jsonSchema").get("type").asText()).isEqualTo("object");
        JsonNode pages = sent.get("pages");
        assertThat(pages.size()).isEqualTo(2);
        assertThat(pages.get(0).get("pageNumber").asInt()).isEqualTo(1);
        assertThat(pages.get(0).get("text").asText()).isEqualTo("Invoice INV-1");
        assertThat(pages.get(1).get("pageNumber").asInt()).isEqualTo(2);
        assertThat(pages.get(1).get("text").asText()).isEqualTo("Total 42.50");
        verify(document).close();
    }

    @Test
    void sendsPageRangeAndPageScope() throws IOException {
        PDDocument document = stubDocument(3);
        when(pdfContentExtractor.extractPageTextRaw(any(PDDocument.class), anyInt()))
                .thenAnswer(
                        invocation -> "text for page " + invocation.getArgument(1, Integer.class));
        when(aiEngineClient.post(eq("/api/v1/documents/extract"), anyString(), isNull()))
                .thenReturn("{\"items\":[]}");

        ResponseEntity<String> response =
                controller.extractStructured(pdfFile(), SCHEMA, "2-3", "  ", "page");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode sent = sentBody();
        assertThat(sent.get("scope").asText()).isEqualTo("page");
        assertThat(sent.get("instructions").isNull()).isTrue();
        assertThat(sent.get("pageRange").get("start").asInt()).isEqualTo(2);
        assertThat(sent.get("pageRange").get("end").asInt()).isEqualTo(3);
        JsonNode pages = sent.get("pages");
        assertThat(pages.size()).isEqualTo(2);
        assertThat(pages.get(0).get("pageNumber").asInt()).isEqualTo(2);
        assertThat(pages.get(1).get("pageNumber").asInt()).isEqualTo(3);
        verify(document).close();
    }

    @Test
    void keepsBlankPagesAsEmptyText() throws IOException {
        PDDocument document = stubDocument(2);
        when(pdfContentExtractor.extractPageTextRaw(document, 1)).thenReturn("page one");
        when(pdfContentExtractor.extractPageTextRaw(document, 2)).thenReturn(null);
        when(aiEngineClient.post(eq("/api/v1/documents/extract"), anyString(), isNull()))
                .thenReturn("{\"items\":[]}");

        controller.extractStructured(pdfFile(), SCHEMA, null, null, "page");

        JsonNode sent = sentBody();
        JsonNode pages = sent.get("pages");
        assertThat(pages.size()).isEqualTo(2);
        assertThat(pages.get(1).get("pageNumber").asInt()).isEqualTo(2);
        assertThat(pages.get(1).get("text").asText()).isEmpty();
    }

    @Test
    void rejectsNonObjectSchemaWithoutLoadingPdfOrCallingEngine() {
        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), "[1,2]", null, null, "document"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verifyNoInteractions(pdfDocumentFactory, aiEngineClient);
    }

    @Test
    void rejectsMalformedSchemaWithoutLoadingPdfOrCallingEngine() {
        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), "{not json", null, null, "document"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verifyNoInteractions(pdfDocumentFactory, aiEngineClient);
    }

    @Test
    void rejectsOversizedSchemaWithoutLoadingPdfOrCallingEngine() {
        String schema = "{\"type\":\"object\",\"description\":\"" + "x".repeat(65_536) + "\"}";

        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), schema, null, null, "document"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verifyNoInteractions(pdfDocumentFactory, aiEngineClient);
    }

    @Test
    void rejectsOverlongInstructionsWithoutLoadingPdfOrCallingEngine() {
        String instructions = "x".repeat(StructuredExtractController.MAX_INSTRUCTIONS_CHARS + 1);

        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), SCHEMA, null, instructions, "document"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verifyNoInteractions(pdfDocumentFactory, aiEngineClient);
    }

    @Test
    void rejectsUnknownScopeWithoutLoadingPdfOrCallingEngine() {
        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), SCHEMA, null, null, "chapter"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verifyNoInteractions(pdfDocumentFactory, aiEngineClient);
    }

    @Test
    void rejectsNonPdfUploadBeforeEngine() {
        MultipartFile textFile =
                new MockMultipartFile(
                        "fileInput",
                        "notes.txt",
                        MediaType.TEXT_PLAIN_VALUE,
                        "hello".getBytes(StandardCharsets.UTF_8));

        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        textFile, SCHEMA, null, null, "document"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verifyNoInteractions(pdfDocumentFactory, aiEngineClient);
    }

    @Test
    void rejectsDocumentOverPageLimitWhenNoRangeGiven() throws IOException {
        PDDocument document = stubDocument(StructuredExtractController.MAX_PAGES + 1);

        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), SCHEMA, null, null, "document"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verify(document).close();
        verify(pdfContentExtractor, never()).extractPageTextRaw(any(), anyInt());
        verifyNoInteractions(aiEngineClient);
    }

    @Test
    void rejectsPageRangeOverLimitAndOutOfBounds() throws IOException {
        PDDocument document = stubDocument(StructuredExtractController.MAX_PAGES + 1);

        ResponseStatusException tooMany =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(),
                                        SCHEMA,
                                        "1-" + (StructuredExtractController.MAX_PAGES + 1),
                                        null,
                                        "document"));
        assertEquals(HttpStatus.BAD_REQUEST, tooMany.getStatusCode());

        ResponseStatusException outOfBounds =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), SCHEMA, "4-999", null, "document"));
        assertEquals(HttpStatus.BAD_REQUEST, outOfBounds.getStatusCode());

        ResponseStatusException badFormat =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), SCHEMA, "page 2", null, "document"));
        assertEquals(HttpStatus.BAD_REQUEST, badFormat.getStatusCode());

        verify(pdfContentExtractor, never()).extractPageTextRaw(any(), anyInt());
        verifyNoInteractions(aiEngineClient);
        assertThat(List.of(tooMany, outOfBounds, badFormat))
                .allSatisfy(
                        error ->
                                assertThat(error.getStatusCode())
                                        .isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void rejectsSelectedPagesOverCharacterLimit() throws IOException {
        PDDocument document = stubDocument(1);
        when(pdfContentExtractor.extractPageTextRaw(document, 1))
                .thenReturn("x".repeat(StructuredExtractController.MAX_CHARACTERS + 1));

        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), SCHEMA, null, null, "document"));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        verify(document).close();
        verifyNoInteractions(aiEngineClient);
    }

    @Test
    void rejectsWhenAiEngineDisabled() {
        doThrow(
                        new ResponseStatusException(
                                HttpStatus.SERVICE_UNAVAILABLE, "AI engine is disabled"))
                .when(aiFeatureGate)
                .requireEnabled();

        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class,
                        () ->
                                controller.extractStructured(
                                        pdfFile(), SCHEMA, null, null, "document"));

        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, ex.getStatusCode());
        verifyNoInteractions(pdfDocumentFactory, aiEngineClient);
    }
}
