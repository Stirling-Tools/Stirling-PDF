package stirling.software.common.service;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.URLConnection;
import java.net.URLDecoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import org.slf4j.MDC;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Instance;
import jakarta.servlet.ServletContext;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.Environment;
import stirling.software.common.io.FileSystemResource;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.Role;
import stirling.software.common.util.Beans;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatusCode;
import stirling.software.common.web.HttpStatusCodeException;
import stirling.software.common.web.MultiValueMap;
import stirling.software.common.web.ResponseEntity;

import tools.jackson.databind.json.JsonMapper;

/**
 * Dispatches HTTP POST requests to internal Stirling API endpoints via loopback. Used by
 * PipelineProcessor and AiWorkflowService to execute tool operations programmatically without
 * leaving the JVM network stack.
 */
@ApplicationScoped
@Slf4j
public class InternalApiClient {

    // Allowlist for internal dispatch. Matches fixed namespace prefixes,
    // but rejects traversal (..), URL-encoding (%), query/fragment, backslashes, and any other
    // character that could alter the resolved endpoint on the local Spring server.
    //
    // The second alternation carves out `/api/v1/ai/tools/*` specifically — AI tools are
    // dispatchable, but the broader `/api/v1/ai/` surface (orchestrate, health, etc.) is
    // intentionally NOT permitted to avoid plan steps re-entering the orchestrator.
    //
    // `/api/v1/integration/*` holds third-party steps (external API call, Purview labelling,
    // ConsignO). They reach outside the JVM, so the namespace is deliberately kept to tools that
    // dereference an admin-owned connection rather than a caller-supplied host — see
    // ApiConnectionResolver.
    //
    // Of `/api/v1/form/*` only filling and listing fields are dispatchable; the editor's own
    // field editing endpoints stay out.
    private static final Pattern ALLOWED_ENDPOINT_PATH =
            Pattern.compile(
                    "^/api/v1/(general|misc|security|convert|filter|integration|docparse)(/[A-Za-z0-9_-]+)+$"
                            + "|^/api/v1/ai/tools(/[A-Za-z0-9_-]+)+$"
                            + "|^/api/v1/form/(fill|fields)$");

    /**
     * Marker propagated on every internal sub-step dispatch so the saas PAYG interceptor classifies
     * the call as {@code BillingCategory.AUTOMATION}. By construction every {@link
     * InternalApiClient#post} caller is an automation surface (pipeline executor, AI workflow,
     * policy runner) running a child tool inside a parent automation flow — see the saas {@code
     * PaygChargeInterceptor.determineCategory} precedence chain, where this header dominates any
     * per-tool {@code @RequiresFeature} annotation.
     */
    public static final String AUTOMATION_HEADER = "X-Stirling-Automation";

    /**
     * Header carrying the parent policy's name onto each sub-step dispatch, read from MDC key
     * {@link #POLICY_NAME_MDC_KEY} (set by the policy runner on the worker thread). Lets the audit
     * layer attribute a tool step to the policy that ran it, instead of showing it as a bare direct
     * call.
     */
    public static final String POLICY_NAME_HEADER = "X-Stirling-Policy-Name";

    /** MDC key the policy runner stamps with the running policy's name; forwarded as a header. */
    public static final String POLICY_NAME_MDC_KEY = "auditPolicyName";

    private final ServletContext servletContext;
    private final UserServiceInterface userService;
    private final TempFileManager tempFileManager;
    private final Environment environment;
    private final Duration readTimeout;
    private final HttpClient httpClient;
    private final Instance<io.quarkus.vertx.http.HttpServer> httpServer;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    public InternalApiClient(
            ServletContext servletContext,
            Instance<UserServiceInterface> userService,
            TempFileManager tempFileManager,
            Environment environment,
            ApplicationProperties applicationProperties,
            Instance<io.quarkus.vertx.http.HttpServer> httpServer) {
        this.httpServer = httpServer;
        this.servletContext = servletContext;
        this.userService = Beans.getIfAvailable(userService);
        this.tempFileManager = tempFileManager;
        this.environment = environment;
        ApplicationProperties.InternalApi internalApi = applicationProperties.getInternalApi();
        // A bounded read timeout is what protects the workflow when an internal tool hangs
        // (e.g. an infinite loop in a PDF processing service). The connect timeout is short
        // because this is a loopback call; if connecting takes longer than a few seconds the
        // local server is itself unhealthy.
        this.readTimeout = Duration.ofSeconds(internalApi.getReadTimeoutSeconds());
        this.httpClient =
                HttpClient.newBuilder()
                        .version(HttpClient.Version.HTTP_1_1)
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .connectTimeout(Duration.ofSeconds(internalApi.getConnectTimeoutSeconds()))
                        .build();
    }

    /**
     * POST to an internal API endpoint. The endpointPath must start with one of the allowed
     * prefixes (e.g. {@code /api/v1/misc/compress-pdf}).
     *
     * @param endpointPath API path (e.g. {@code /api/v1/general/rotate-pdf})
     * @param body multipart form body (fileInput + parameters)
     * @return response with the result file as a {@link TempFileResource} body
     */
    public ResponseEntity<Resource> post(String endpointPath, MultiValueMap<String, Object> body) {
        validateUrl(endpointPath);
        String url = getBaseUrl() + endpointPath;

        HttpHeaders headers = new HttpHeaders();
        String apiKey = getApiKeyForUser();
        if (apiKey != null && !apiKey.isEmpty()) {
            headers.add("X-API-KEY", apiKey);
        }
        // Tag the sub-step as automation so PAYG bills it under AUTOMATION regardless of which
        // tool-level @RequiresFeature annotation the dispatched controller carries (e.g. an AI-OCR
        // step inside a policy run must bill as AUTOMATION, not AI). Set unconditionally because
        // every caller of this dispatcher is an automation surface by design.
        headers.add(AUTOMATION_HEADER, "true");
        // Propagate the current automation run id (set by the orchestrator around its dispatch
        // loop) so the PAYG interceptor groups every sub-step of this one run into a single charge,
        // and never merges two separate runs that happen to touch identical bytes. Absent → the
        // receiving call is treated as standalone. See AutomationRunContext.
        String runId = AutomationRunContext.current();
        if (runId != null && !runId.isEmpty()) {
            headers.add(AutomationRunContext.RUN_ID_HEADER, runId);
        }
        // Each source document gets its own charge grouping and step allowance on a linked
        // instance. SaaS groups by lineage instead.
        String documentId = AutomationRunContext.currentDocument();
        if (documentId != null && !documentId.isEmpty()) {
            headers.add(AutomationRunContext.DOCUMENT_ID_HEADER, documentId);
        }

        // Forward the parent policy name (set in MDC by the policy runner) so the audited sub-step
        // ties back to its policy. Single-line, length-capped: it becomes an HTTP header value.
        String policyName = MDC.get(POLICY_NAME_MDC_KEY);
        if (policyName != null && !policyName.isBlank()) {
            String safe = policyName.replaceAll("[\\r\\n]", " ").trim();
            if (safe.length() > 200) {
                safe = safe.substring(0, 200);
            }
            if (!safe.isEmpty()) {
                headers.add(POLICY_NAME_HEADER, safe);
            }
        }

        String boundary = "stirling-" + UUID.randomUUID();
        HttpRequest request =
                HttpRequest.newBuilder(URI.create(url))
                        .timeout(readTimeout)
                        .headers(flatten(headers))
                        .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                        .POST(multipartBody(body, boundary))
                        .build();

        HttpResponse<InputStream> response;
        try {
            response = httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
        } catch (HttpTimeoutException e) {
            throw new InternalApiTimeoutException(endpointPath, readTimeout, e);
        } catch (IOException e) {
            throw new UncheckedIOException("I/O error on POST request for \"" + url + "\"", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted calling " + endpointPath, e);
        }

        HttpHeaders responseHeaders = new HttpHeaders();
        response.headers()
                .map()
                .forEach(
                        (name, values) -> {
                            if (!name.startsWith(":")) {
                                values.forEach(v -> responseHeaders.add(name, v));
                            }
                        });
        HttpStatusCode status = HttpStatusCode.valueOf(response.statusCode());
        try (InputStream in = response.body()) {
            if (status.isError()) {
                byte[] errorBody = in.readAllBytes();
                stirling.software.common.web.HttpStatus known =
                        stirling.software.common.web.HttpStatus.resolve(status.value());
                throw HttpStatusCodeException.of(
                        status,
                        known == null ? "" : known.getReasonPhrase(),
                        responseHeaders,
                        errorBody,
                        StandardCharsets.UTF_8);
            }
            TempFile tempFile = tempFileManager.createManagedTempFile("internal-api");
            try {
                Files.copy(
                        in, tempFile.getPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                String filename = extractFilename(responseHeaders);
                TempFileResource resource = new TempFileResource(tempFile, filename);
                return ResponseEntity.status(status).headers(responseHeaders).body(resource);
            } catch (IOException | RuntimeException e) {
                // The caller never receives this file, so nobody else can delete it
                tempFile.close();
                throw e;
            }
        } catch (HttpTimeoutException e) {
            throw new InternalApiTimeoutException(endpointPath, readTimeout, e);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String[] flatten(HttpHeaders headers) {
        List<String> out = new ArrayList<>();
        headers.forEach(
                (name, values) -> {
                    for (String v : values) {
                        out.add(name);
                        out.add(v);
                    }
                });
        return out.toArray(new String[0]);
    }

    /** Streams files and writes scalars as text, other objects as JSON (as RestTemplate did). */
    static HttpRequest.BodyPublisher multipartBody(
            MultiValueMap<String, Object> body, String boundary) {
        List<HttpRequest.BodyPublisher> parts = new ArrayList<>();
        for (Map.Entry<String, List<Object>> entry : body.entrySet()) {
            for (Object value : entry.getValue()) {
                if (value == null) {
                    continue;
                }
                StringBuilder head = new StringBuilder();
                head.append("--").append(boundary).append("\r\n");
                head.append("Content-Disposition: form-data; name=\"")
                        .append(escapeQuoted(entry.getKey()))
                        .append('"');
                if (value instanceof Resource resource) {
                    String filename = resource.getFilename();
                    if (filename != null) {
                        head.append("; filename=\"").append(escapeQuoted(filename)).append('"');
                    }
                    String type =
                            filename == null
                                    ? null
                                    : URLConnection.guessContentTypeFromName(filename);
                    head.append("\r\nContent-Type: ")
                            .append(type == null ? "application/octet-stream" : type)
                            .append("\r\n\r\n");
                    parts.add(
                            HttpRequest.BodyPublishers.ofString(
                                    head.toString(), StandardCharsets.UTF_8));
                    parts.add(
                            HttpRequest.BodyPublishers.ofInputStream(
                                    () -> {
                                        try {
                                            return resource.getInputStream();
                                        } catch (IOException e) {
                                            throw new UncheckedIOException(e);
                                        }
                                    }));
                } else {
                    boolean scalar =
                            value instanceof CharSequence
                                    || value instanceof Number
                                    || value instanceof Boolean
                                    || value instanceof Enum<?>;
                    String text = scalar ? value.toString() : JSON.writeValueAsString(value);
                    head.append("\r\nContent-Type: ")
                            .append(scalar ? "text/plain;charset=UTF-8" : "application/json")
                            .append("\r\n\r\n")
                            .append(text);
                    parts.add(
                            HttpRequest.BodyPublishers.ofString(
                                    head.toString(), StandardCharsets.UTF_8));
                }
                parts.add(HttpRequest.BodyPublishers.ofString("\r\n"));
            }
        }
        parts.add(HttpRequest.BodyPublishers.ofString("--" + boundary + "--\r\n"));
        return HttpRequest.BodyPublishers.concat(parts.toArray(new HttpRequest.BodyPublisher[0]));
    }

    private static String escapeQuoted(String value) {
        return value.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\r", "")
                .replace("\n", "");
    }

    /**
     * Extract the filename from a response's {@code Content-Disposition} header. Returns {@code
     * null} if the header is missing or has no filename.
     */
    private static String extractFilename(HttpHeaders headers) {
        String contentDisposition = headers.getFirst(HttpHeaders.CONTENT_DISPOSITION);
        if (contentDisposition == null || contentDisposition.isBlank()) {
            return null;
        }
        for (String part : contentDisposition.split(";")) {
            String trimmed = part.trim();
            if (trimmed.startsWith("filename")) {
                String[] kv = trimmed.split("=", 2);
                if (kv.length != 2) {
                    continue;
                }
                String value = kv[1].trim().replace("\"", "");
                return URLDecoder.decode(value, StandardCharsets.UTF_8);
            }
        }
        return null;
    }

    private String getBaseUrl() {
        // Lazy so desktop mode (port 0) and tests dispatch to the port actually bound
        String port = null;
        if (httpServer != null && httpServer.isResolvable() && httpServer.get().getPort() > 0) {
            port = String.valueOf(httpServer.get().getPort());
        }
        if (port == null) {
            port = environment.getProperty("quarkus.http.port", "8080");
        }
        return "http://localhost:" + port + servletContext.getContextPath();
    }

    private String getApiKeyForUser() {
        if (userService == null) return "";
        String username = userService.getCurrentUsername();
        if (username != null && !username.equals("anonymousUser")) {
            return userService.getApiKeyForUser(username);
        }
        return userService.getApiKeyForUser(Role.INTERNAL_API_USER.getRoleId());
    }

    /** Whether {@link #post} would dispatch to this path rather than refuse it. */
    public static boolean isDispatchable(String endpointPath) {
        return endpointPath != null && ALLOWED_ENDPOINT_PATH.matcher(endpointPath).matches();
    }

    private void validateUrl(String endpointPath) {
        if (!isDispatchable(endpointPath)) {
            log.warn("Blocked internal API request to disallowed path: {}", endpointPath);
            throw new SecurityException(
                    "Internal API dispatch not permitted for endpoint: " + endpointPath);
        }
    }

    /**
     * A {@link FileSystemResource} that holds a reference to its backing {@link TempFile}.
     *
     * <p>If a display filename is supplied (typically parsed from the upstream response's {@code
     * Content-Disposition} header), it is returned from {@link #getFilename()} instead of the
     * underlying temp file's path-based name.
     */
    public static class TempFileResource extends FileSystemResource {
        private final TempFile tempFile;
        private final String displayFilename;

        public TempFileResource(TempFile tempFile) {
            this(tempFile, null);
        }

        public TempFileResource(TempFile tempFile, String displayFilename) {
            super(tempFile.getFile());
            this.tempFile = tempFile;
            this.displayFilename = displayFilename;
        }

        public TempFile getTempFile() {
            return tempFile;
        }

        @Override
        public String getFilename() {
            return displayFilename != null ? displayFilename : super.getFilename();
        }
    }
}
