package stirling.software.SPDF.controller.web;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.error.NoResourceFoundException;

class ReactRoutingControllerTest {

    private ReactRoutingController controller;
    private HttpServletRequest request;

    @BeforeEach
    void setUp() throws Exception {
        controller = new ReactRoutingController();
        request = mock(HttpServletRequest.class);

        // Set contextPath via reflection (normally injected by Spring @Value)
        setField("contextPath", "/");
    }

    private void setField(String name, Object value) throws Exception {
        Field field = ReactRoutingController.class.getDeclaredField(name);
        field.setAccessible(true);
        field.set(controller, value);
    }

    // --- init() and serveIndexHtml with fallback ---

    @Test
    void init_noIndexHtml_usesFallback() {
        // In test env, no classpath static/index.html and no external file
        controller.init();

        ResponseEntity<String> response = controller.serveIndexHtml(request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(MediaType.TEXT_HTML, response.getHeaders().getContentType());
        String body = response.getBody();
        assertNotNull(body);
        assertTrue(body.contains("Stirling PDF"));
    }

    @Test
    void serveIndexHtml_returnsCachedContent() {
        controller.init();

        ResponseEntity<String> response1 = controller.serveIndexHtml(request);
        ResponseEntity<String> response2 = controller.serveIndexHtml(request);

        // Both should return the same cached content
        assertEquals(response1.getBody(), response2.getBody());
    }

    @Test
    void serveIndexHtml_contentTypeIsHtml() {
        controller.init();

        ResponseEntity<String> response = controller.serveIndexHtml(request);

        assertEquals(MediaType.TEXT_HTML, response.getHeaders().getContentType());
    }

    // --- auth callback ---

    @Test
    void serveAuthCallback_returnsIndexHtml() {
        controller.init();

        ResponseEntity<String> response = controller.serveAuthCallback(request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertTrue(response.getBody().contains("Stirling PDF"));
    }

    @Test
    void serveShareLinkPage_returnsIndexHtml() {
        controller.init();

        ResponseEntity<String> response = controller.serveShareLinkPage(request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(MediaType.TEXT_HTML, response.getHeaders().getContentType());
        String body = response.getBody();
        assertNotNull(body);
        assertTrue(body.contains("Stirling PDF"));
    }

    // --- mobile scanner route ---

    @Test
    void serveMobileScanner_webMode_servesSpaNotUploadPage() {
        controller.init();

        ResponseEntity<String> response = controller.serveMobileScanner(request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String body = response.getBody();
        assertNotNull(body);
        assertFalse(body.contains("Take Photo"));
    }

    @Test
    void serveMobileScanner_desktopMode_servesStaticUploadPage() {
        controller.init();
        System.setProperty("STIRLING_PDF_TAURI_MODE", "true");
        try {
            ResponseEntity<String> response = controller.serveMobileScanner(request);

            assertEquals(HttpStatus.OK, response.getStatusCode());
            assertEquals(MediaType.TEXT_HTML, response.getHeaders().getContentType());
            String body = response.getBody();
            assertNotNull(body);
            assertTrue(body.contains("Mobile Upload"));
            assertTrue(body.contains("Take Photo"));
        } finally {
            System.clearProperty("STIRLING_PDF_TAURI_MODE");
        }
    }

    // --- tauri auth callback ---

    @Test
    void serveTauriAuthCallback_returnsCallbackHtml() {
        controller.init();

        ResponseEntity<String> response = controller.serveTauriAuthCallback(request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(MediaType.TEXT_HTML, response.getHeaders().getContentType());
        String body = response.getBody();
        assertNotNull(body);
        assertTrue(body.contains("Authentication"));
    }

    @Test
    void serveTauriAuthCallback_containsDeepLinkScript() {
        controller.init();

        ResponseEntity<String> response = controller.serveTauriAuthCallback(request);

        String body = response.getBody();
        assertNotNull(body);
        assertTrue(body.contains("stirlingpdf://auth/sso-complete"));
    }

    // --- forwarding routes ---

    @Test
    void forwardRootPaths_noPrerenderedFile_fallsBackToIndexHtml() throws Exception {
        controller.init();

        // No prerendered compress.html on the test classpath -> generic shell.
        ResponseEntity<String> response = controller.forwardRootPaths(request, "compress");

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertTrue(response.getBody().contains("Stirling PDF"));
    }

    @Test
    void forwardRootPaths_unsafeSegment_fallsBackToIndexHtml() throws Exception {
        controller.init();

        // A dotted segment must never be turned into a file lookup.
        ResponseEntity<String> response = controller.forwardRootPaths(request, "e.tag");

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
    }

    @Test
    void forwardNestedPaths_servesIndexHtml() throws Exception {
        controller.init();

        ResponseEntity<String> response =
                controller.forwardNestedPaths(request, "settings", "people");

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
    }

    @Test
    void forwardRootPaths_prerenderedFile_servesItAndCachesIt() throws Exception {
        controller.init();

        // static/prerender-test.html is a test-resource fixture on the classpath.
        ResponseEntity<String> response = controller.forwardRootPaths(request, "prerender-test");

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertTrue(response.getBody().contains("<title>Prerender Test - Stirling PDF</title>"));
        // context path applied on the way out, then memoised under the route key
        assertTrue(response.getBody().contains("window.STIRLING_PDF_API_BASE_URL"));
        assertEquals(Set.of("prerender-test"), prerenderedCache().keySet());
    }

    @Test
    void forwardPaths_unknownRoutes_neverGrowTheCache() throws Exception {
        controller.init();

        for (int i = 0; i < 100; i++) {
            controller.forwardRootPaths(request, "not-a-route-" + i);
            controller.forwardNestedPaths(request, "not-a-route-" + i, "child-" + i);
        }

        // An unrouted path must not be able to allocate a cache entry.
        assertTrue(prerenderedCache().isEmpty());
    }

    @SuppressWarnings("unchecked")
    private Map<String, String> prerenderedCache() throws Exception {
        Field field = ReactRoutingController.class.getDeclaredField("prerenderedCache");
        field.setAccessible(true);
        return (Map<String, String>) field.get(controller);
    }

    // --- deep-link SPA fallback (router function) ---

    @Test
    void isSpaFallbackRoute_acceptsDeepSpaPaths() {
        assertTrue(ReactRoutingController.isSpaFallbackRoute("/processor/pipelines/new"));
        assertTrue(ReactRoutingController.isSpaFallbackRoute("/processor/pipelines/123/runs/456"));
        assertTrue(ReactRoutingController.isSpaFallbackRoute("/workflow/sign/some-token"));
        assertTrue(ReactRoutingController.isSpaFallbackRoute("/processor/pipelines/new/"));
        // "pipelines" must not be swallowed by the "pipeline" exclusion
        assertTrue(ReactRoutingController.isSpaFallbackRoute("/pipelines"));
    }

    @Test
    void isSpaFallbackRoute_rejectsBackendStaticAndFilePaths() {
        assertFalse(ReactRoutingController.isSpaFallbackRoute("/api/v1/some/endpoint"));
        assertFalse(ReactRoutingController.isSpaFallbackRoute("/pipeline"));
        assertFalse(ReactRoutingController.isSpaFallbackRoute("/pipeline/anything"));
        assertFalse(ReactRoutingController.isSpaFallbackRoute("/assets/deep/path"));
        assertFalse(ReactRoutingController.isSpaFallbackRoute("/processor/pipelines/file.js"));
        assertFalse(ReactRoutingController.isSpaFallbackRoute("/branding/sub/logo.png"));
        assertFalse(ReactRoutingController.isSpaFallbackRoute("/"));
        assertFalse(ReactRoutingController.isSpaFallbackRoute(""));
        assertFalse(ReactRoutingController.isSpaFallbackRoute(null));
    }

    @Test
    void spaDeepLinkFallback_servesIndexForDeepRoute() {
        controller.init();

        ResponseEntity<String> response =
                controller.spaDeepLinkFallback(request, "processor/pipelines/new");

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertTrue(response.getBody().contains("Stirling PDF"));
    }

    @Test
    void spaDeepLinkFallback_ignoresApiFilesAndNonGet() throws Exception {
        controller.init();

        assertThrows(
                NoResourceFoundException.class,
                () -> controller.spaDeepLinkFallback(request, "api/v1/policies/run"));
        assertThrows(
                NoResourceFoundException.class,
                () -> controller.spaDeepLinkFallback(request, "branding/sub/logo.png"));
        Method fallback = deepLinkMethod();
        assertTrue(fallback.isAnnotationPresent(GET.class));
        assertFalse(fallback.isAnnotationPresent(POST.class));
    }

    @Test
    void spaDeepLinkFallback_onlyTakesPathsNoOtherRouteCanOwn() throws Exception {
        // JAX-RS prefers literal routes; the template must also never match one or two segments
        String template = deepLinkMethod().getAnnotation(Path.class).value();
        String regex = template.substring(template.indexOf(':') + 1, template.length() - 1);
        Pattern deep = Pattern.compile(regex);

        assertTrue(deep.matcher("processor/pipelines/new").matches());
        assertFalse(deep.matcher("settings/people").matches());
        assertFalse(deep.matcher("compress").matches());
        assertFalse(deep.matcher("processor/pipelines/file.js").matches());
    }

    private static Method deepLinkMethod() throws Exception {
        return ReactRoutingController.class.getMethod(
                "spaDeepLinkFallback", HttpServletRequest.class, String.class);
    }

    // --- context path handling ---

    @Test
    void fallbackHtml_contextPathWithoutTrailingSlash_addsSlash() throws Exception {
        setField("contextPath", "/myapp");
        controller.init();

        ResponseEntity<String> response = controller.serveIndexHtml(request);

        String body = response.getBody();
        assertNotNull(body);
        assertTrue(body.contains("/myapp/"));
    }

    @Test
    void fallbackHtml_contextPathWithTrailingSlash_preserves() throws Exception {
        setField("contextPath", "/myapp/");
        controller.init();

        ResponseEntity<String> response = controller.serveIndexHtml(request);

        String body = response.getBody();
        assertNotNull(body);
        assertTrue(body.contains("/myapp/"));
    }

    @Test
    void callbackHtml_containsBaseHref() {
        controller.init();

        ResponseEntity<String> response = controller.serveTauriAuthCallback(request);

        String body = response.getBody();
        assertNotNull(body);
        assertTrue(body.contains("<base href="));
    }
}
