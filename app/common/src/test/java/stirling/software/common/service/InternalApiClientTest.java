package stirling.software.common.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import jakarta.servlet.ServletContext;

import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.test.Instances;
import stirling.software.common.test.MockEnvironment;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.LinkedMultiValueMap;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultiValueMap;
import stirling.software.common.web.ResponseEntity;

/**
 * Dispatches to a loopback JDK HttpServer on an ephemeral port instead of a mocked RestTemplate.
 */
@ExtendWith(MockitoExtension.class)
class InternalApiClientTest {

    @Mock ServletContext servletContext;
    @Mock UserServiceInterface userService;
    @Mock TempFileManager tempFileManager;

    @TempDir Path tempDir;

    private HttpServer server;
    private final Map<String, RecordedRequest> requests = new ConcurrentHashMap<>();
    private volatile long responseDelayMs = 0;

    InternalApiClient client;

    record RecordedRequest(com.sun.net.httpserver.Headers headers, String body) {}

    @BeforeEach
    void setUp() throws IOException {
        lenient().when(servletContext.getContextPath()).thenReturn("");
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/", this::handle);
        server.start();
        client = newClient(server.getAddress().getPort(), new ApplicationProperties());
    }

    @AfterEach
    void tearDown() {
        server.stop(0);
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (InputStream in = exchange.getRequestBody()) {
            String body = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            requests.put(
                    exchange.getRequestURI().getPath(),
                    new RecordedRequest(exchange.getRequestHeaders(), body));
        }
        if (responseDelayMs > 0) {
            try {
                Thread.sleep(responseDelayMs);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        byte[] payload = "ok".getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders()
                .add(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"out.pdf\"");
        exchange.getResponseHeaders().add("Content-Type", MediaType.APPLICATION_PDF_VALUE);
        try {
            exchange.sendResponseHeaders(200, payload.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(payload);
            }
        } catch (IOException ignored) {
            // Client gave up (timeout test)
        }
    }

    private InternalApiClient newClient(int port, ApplicationProperties applicationProperties) {
        MockEnvironment environment =
                new MockEnvironment().withProperty("quarkus.http.port", String.valueOf(port));
        return new InternalApiClient(
                servletContext,
                Instances.of(userService),
                tempFileManager,
                environment,
                applicationProperties,
                null);
    }

    private TempFile stubTempFile(Path path) throws IOException {
        TempFile tempFile = mock(TempFile.class);
        when(tempFile.getPath()).thenReturn(path);
        lenient().when(tempFile.getFile()).thenReturn(path.toFile());
        when(tempFileManager.createManagedTempFile("internal-api")).thenReturn(tempFile);
        return tempFile;
    }

    @Test
    void postTagsRequestAsAutomation() throws Exception {
        // Every InternalApiClient.post() caller is a parent automation flow dispatching a child
        // tool, so the saas PAYG interceptor must see the literal "true" automation marker.
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("fileInput", namedResource("input.pdf", "data"));
        stubTempFile(tempDir.resolve("automation.tmp"));

        client.post("/api/v1/general/merge-pdfs", body);

        RecordedRequest request = requests.get("/api/v1/general/merge-pdfs");
        assertNotNull(request);
        assertEquals(
                "true",
                request.headers().getFirst(InternalApiClient.AUTOMATION_HEADER),
                "Sub-step dispatch must carry the automation marker header");
    }

    @Test
    void postDoesNotForceContentType() throws Exception {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("fileInput", namedResource("input.pdf", "data"));
        stubTempFile(tempDir.resolve("content-type.tmp"));

        ResponseEntity<Resource> response = client.post("/api/v1/general/merge-pdfs", body);

        assertNotNull(response);
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals("out.pdf", response.getBody().getFilename());
        // The body is encoded as a multipart form, never a forced fixed type such as JSON
        String contentType =
                requests.get("/api/v1/general/merge-pdfs").headers().getFirst("Content-Type");
        assertTrue(contentType.startsWith("multipart/form-data"), contentType);
        assertTrue(contentType.contains("boundary="), contentType);
    }

    @Test
    void postWrapsSocketTimeoutAsInternalApiTimeoutException() {
        // A hung tool must surface as a typed timeout carrying the endpoint and read timeout.
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("fileInput", namedResource("input.pdf", "data"));
        ApplicationProperties properties = new ApplicationProperties();
        properties.getInternalApi().setReadTimeoutSeconds(1);
        InternalApiClient shortTimeoutClient = newClient(server.getAddress().getPort(), properties);
        responseDelayMs = 3_000;

        InternalApiTimeoutException thrown =
                assertThrows(
                        InternalApiTimeoutException.class,
                        () -> shortTimeoutClient.post("/api/v1/general/merge-pdfs", body));

        assertEquals("/api/v1/general/merge-pdfs", thrown.getEndpointPath());
        assertNotNull(thrown.getReadTimeout());
        assertTrue(thrown.getMessage().contains("/api/v1/general/merge-pdfs"));
    }

    @Test
    void postRethrowsNonTimeoutResourceAccessExceptionAsIs() throws Exception {
        // Connection refused is not a timeout and must not be reported as "tool didn't respond".
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("fileInput", namedResource("input.pdf", "data"));
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            closedPort = socket.getLocalPort();
        }
        InternalApiClient refusedClient = newClient(closedPort, new ApplicationProperties());

        UncheckedIOException thrown =
                assertThrows(
                        UncheckedIOException.class,
                        () -> refusedClient.post("/api/v1/general/merge-pdfs", body));
        assertInstanceOf(ConnectException.class, thrown.getCause());
    }

    @Test
    void postRejectsDisallowedPath() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(SecurityException.class, () -> client.post("/api/v1/admin/settings", body));
    }

    @Test
    void postRejectsUserEndpointsIncludingApiKeyEndpoint() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();

        assertThrows(SecurityException.class, () -> client.post("/api/v1/user/get-api-key", body));
    }

    @Test
    void postRejectsAiEndpointsOutsideToolsSubnamespace() {
        // Only /api/v1/ai/tools/* is dispatchable; re-entering /orchestrate risks recursion.
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(SecurityException.class, () -> client.post("/api/v1/ai/orchestrate", body));
    }

    @Test
    void postAllowsOnlyFillingAndListingFormFields() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        // The editor's field editing endpoints stay out of internal dispatch.
        assertThrows(SecurityException.class, () -> client.post("/api/v1/form/edit-fields", body));
        assertThrows(SecurityException.class, () -> client.post("/api/v1/form/fill/x", body));
        assertTrue(InternalApiClient.isDispatchable("/api/v1/form/fill"));
        assertTrue(InternalApiClient.isDispatchable("/api/v1/form/fields"));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {"/api/v1/convert/url/pdf", "/api/v1/ai/tools/create-pdf-from-html-agent"})
    void generatorsWithoutFilesAreSentAsMultipart(String endpoint) throws Exception {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("urlInput", "https://example.com");
        stubTempFile(tempDir.resolve("generator.pdf"));

        assertEquals(HttpStatus.OK, client.post(endpoint, body).getStatusCode());

        RecordedRequest request = requests.get(endpoint);
        assertNotNull(request);
        MediaType contentType =
                MediaType.parseMediaType(request.headers().getFirst("Content-Type"));
        assertTrue(MediaType.MULTIPART_FORM_DATA.isCompatibleWith(contentType));
        assertNotNull(contentType.getParameter("boundary"));
        assertTrue(request.body().contains("name=\"urlInput\""));
        assertTrue(request.body().contains("https://example.com"));
    }

    @Test
    void postAcceptsAiToolsSubnamespace() throws Exception {
        // Agent tool paths are on the allowlist and dispatchable by the plan executor.
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("fileInput", namedResource("input.pdf", "data"));
        stubTempFile(tempDir.resolve("ai-tools.tmp"));

        ResponseEntity<Resource> response = client.post("/api/v1/ai/tools/pdf-comment-agent", body);

        assertNotNull(response);
        assertEquals(HttpStatus.OK, response.getStatusCode());
    }

    @Test
    void postReleasesTempFileWhenResponseCopyFails() throws Exception {
        // E.g. "No space left on device": the partial copy is the file that filled the volume, and
        // the caller has no handle to it.
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("fileInput", namedResource("input.pdf", "data"));
        // Copying into a missing directory makes Files.copy fail mid-response
        TempFile tempFile = stubTempFile(tempDir.resolve("missing-dir").resolve("out.tmp"));

        assertThrows(
                UncheckedIOException.class, () -> client.post("/api/v1/convert/pdf/word", body));

        verify(tempFile).close();
        assertFalse(Files.exists(tempDir.resolve("missing-dir")));
    }

    @Test
    void postRejectsPathTraversal() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(
                SecurityException.class,
                () -> client.post("/api/v1/misc/../../actuator/env", body));
    }

    @Test
    void postRejectsUrlEncodedCharacters() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(
                SecurityException.class, () -> client.post("/api/v1/misc/%2e%2e/actuator", body));
    }

    @Test
    void postRejectsQueryString() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(
                SecurityException.class,
                () -> client.post("/api/v1/misc/compress-pdf?redirect=evil", body));
    }

    @Test
    void postRejectsEmptySegment() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(SecurityException.class, () -> client.post("/api/v1/misc//foo", body));
    }

    @Test
    void postRejectsTrailingSlash() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(SecurityException.class, () -> client.post("/api/v1/misc/foo/", body));
    }

    @Test
    void postRejectsNullPath() {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        assertThrows(SecurityException.class, () -> client.post(null, body));
    }

    /** Create a ByteArrayResource with a filename (required for multipart). */
    private static Resource namedResource(String filename, String content) {
        return new ByteArrayResource(content.getBytes(StandardCharsets.UTF_8)) {
            @Override
            public String getFilename() {
                return filename;
            }
        };
    }
}
