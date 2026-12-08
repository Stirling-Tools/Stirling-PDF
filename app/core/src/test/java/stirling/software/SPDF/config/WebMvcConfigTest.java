package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import stirling.software.SPDF.testutil.FakeHttpServletRequest;
import stirling.software.SPDF.testutil.FakeHttpServletResponse;
import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.io.ClassPathResource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.web.CorsConfiguration;
import stirling.software.common.web.mvc.InterceptorRegistration;
import stirling.software.common.web.mvc.InterceptorRegistry;
import stirling.software.common.web.resource.ResourceHandlerRegistration;
import stirling.software.common.web.resource.ResourceHandlerRegistry;
import stirling.software.common.web.resource.StaticResourceServer;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("WebMvcConfig")
class WebMvcConfigTest {

    private static final String TAURI_PROP = "STIRLING_PDF_TAURI_MODE";

    @Mock private EndpointInterceptor endpointInterceptor;
    @Mock private PdfMetricsInterceptor pdfMetricsInterceptor;
    @Mock private ApplicationProperties applicationProperties;
    @Mock private ApplicationProperties.System system;

    private WebMvcConfig config;
    private String originalTauriProp;

    @BeforeEach
    void setUp() {
        originalTauriProp = System.getProperty(TAURI_PROP);
        System.clearProperty(TAURI_PROP);
        config =
                new WebMvcConfig(endpointInterceptor, pdfMetricsInterceptor, applicationProperties);
    }

    @AfterEach
    void tearDown() {
        if (originalTauriProp == null) {
            System.clearProperty(TAURI_PROP);
        } else {
            System.setProperty(TAURI_PROP, originalTauriProp);
        }
    }

    private List<ResourceHandlerRegistration> registrations(Path staticRoot) {
        ResourceHandlerRegistry registry = new ResourceHandlerRegistry();
        try (MockedStatic<InstallationPathConfig> paths =
                mockStatic(InstallationPathConfig.class)) {
            paths.when(InstallationPathConfig::getStaticPath)
                    .thenReturn(staticRoot + File.separator);
            config.addResourceHandlers(registry);
        }
        return registry.getRegistrations();
    }

    @Nested
    @DisplayName("addInterceptors")
    class AddInterceptors {

        @Test
        @DisplayName("registers both interceptors in order")
        void registersBothInterceptors() {
            InterceptorRegistry registry = new InterceptorRegistry();

            config.addInterceptors(registry);

            assertThat(registry.getRegistrations())
                    .extracting(InterceptorRegistration::getInterceptor)
                    .containsExactly(endpointInterceptor, pdfMetricsInterceptor);
        }
    }

    @Nested
    @DisplayName("addResourceHandlers")
    class AddResourceHandlers {

        @Test
        @DisplayName("registers every resource handler group")
        void registersEveryHandlerGroup(@TempDir Path root) {
            // SW/PWA, assets, images, fonts, branding root files, 11 branding folders,
            // catch-all = 17 handler registrations.
            assertThat(registrations(root)).hasSize(17);
        }

        @Test
        @DisplayName("includes the SPA catch-all and assets patterns")
        void includesKnownPatterns(@TempDir Path root) {
            List<String> allPatterns =
                    registrations(root).stream().flatMap(r -> r.getPatterns().stream()).toList();
            assertThat(allPatterns).contains("/**", "/assets/**", "/sw.js");
        }

        @Test
        @DisplayName("revalidates fonts rather than pinning them immutably for a year")
        void fontsAreRevalidated(@TempDir Path root) {
            // Fourth registration is the fonts group. The names never change
            // across releases, so the tier has to allow revalidation; repeating a
            // 17 MB CJK face is still cheap because an unchanged file answers the
            // conditional request with 304.
            ResourceHandlerRegistration fonts = registrations(root).get(3);
            assertThat(fonts.getPatterns()).containsExactly("/fonts/**");

            String header = fonts.getCacheControl().getHeaderValue();
            assertThat(header).contains("max-age=86400").doesNotContain("immutable");
        }

        @Test
        @DisplayName("keeps custom fonts off every public prefix while bundled assets resolve")
        void customFontsStayPrivate(@TempDir Path root, @TempDir Path outside) throws Exception {
            Path fonts = Files.createDirectories(root.resolve("fonts"));
            Files.writeString(fonts.resolve("Custom.ttf"), "custom");
            Files.createSymbolicLink(
                    fonts.resolve("leak.ttf"),
                    Files.writeString(outside.resolve("target.ttf"), "outside"));
            Files.writeString(root.resolve("favicon.ico"), "custom-icon");
            Files.writeString(
                    Files.createDirectories(root.resolve("js")).resolve("custom.js"), "js");

            StaticResourceServer server = new StaticResourceServer(registrations(root));

            for (String prefix : PUBLIC_PREFIXES) {
                for (String file : List.of("Custom.ttf", "leak.ttf")) {
                    assertThat(get(server, prefix + "/fonts/" + file).getStatus())
                            .as(prefix + "/fonts/" + file)
                            .isEqualTo(404);
                }
            }
            assertThat(get(server, "/css/fonts/bootstrap-icons.woff2").getStatus()).isEqualTo(200);
            assertThat(get(server, "/fonts/DejaVuSans.ttf").getStatus()).isEqualTo(200);
            assertThat(get(server, "/favicon.ico").getContentAsString()).isEqualTo("custom-icon");
            assertThat(get(server, "/js/custom.js").getContentAsString()).isEqualTo("js");
        }

        @Test
        @DisplayName("keeps custom fonts private when the folder is named in another case")
        void customFontsStayPrivateUnderAnyCase(@TempDir Path root) throws Exception {
            Path fonts = Files.createDirectories(root.resolve("fonts"));
            Files.writeString(fonts.resolve("Custom.ttf"), "custom");
            for (String alias : FOLDER_ALIASES) {
                if (!Files.exists(root.resolve(alias))) {
                    Files.createSymbolicLink(root.resolve(alias), fonts);
                }
            }

            StaticResourceServer server = new StaticResourceServer(registrations(root));

            for (String alias : FOLDER_ALIASES) {
                assertThat(get(server, "/" + alias + "/Custom.ttf").getStatus())
                        .as(alias)
                        .isEqualTo(404);
            }
            assertThat(get(server, "/%46onts/Custom.ttf").getStatus()).isEqualTo(404);
            int bundledStatus =
                    new ClassPathResource("static/Fonts/DejaVuSans.ttf").exists() ? 200 : 404;
            assertThat(get(server, "/Fonts/DejaVuSans.ttf").getStatus()).isEqualTo(bundledStatus);
        }

        @Test
        @DisplayName("limits every spelling of the fonts folder to bundled locations")
        void bundledOnlyResolverMatchesEverySpelling(@TempDir Path root) throws Exception {
            Path fonts = Files.createDirectories(root.resolve("fonts"));
            Files.writeString(fonts.resolve("Custom.ttf"), "custom");
            StaticResourceServer server = new StaticResourceServer(registrations(root));

            for (String path :
                    List.of(
                            "fonts/Custom.ttf",
                            "Fonts/Custom.ttf",
                            "FONTS/Custom.ttf",
                            "/fOnTs/Custom.ttf",
                            "%46onts/Custom.ttf",
                            "%2546onts/Custom.ttf",
                            "%46ONTS%2fCustom.ttf",
                            "Fonts\\Custom.ttf",
                            "./Fonts/Custom.ttf",
                            "fonts./Custom.ttf",
                            "Fonts .  /Custom.ttf",
                            "fonts::$INDEX_ALLOCATION/Custom.ttf",
                            "%zzonts/Custom.ttf")) {
                String requestPath = path.startsWith("/") ? path : "/" + path;
                assertThat(server.exists(request(requestPath, null), requestPath))
                        .as(path)
                        .isFalse();
            }
            for (String path :
                    List.of("index.html", "js/fonts/a.ttf", "fontsx/a.ttf", "myfonts/a.ttf")) {
                Path file = root.resolve(path);
                Files.createDirectories(file.getParent());
                Files.writeString(file, "custom");
                assertThat(server.exists(request("/" + path, null), "/" + path)).as(path).isTrue();
            }
        }

        private static final List<String> FOLDER_ALIASES =
                List.of("Fonts", "FONTS", "fOnTs", "fonts.");

        private static final List<String> PUBLIC_PREFIXES =
                List.of(
                        "",
                        "/images",
                        "/icons",
                        "/modern-logo",
                        "/pdfjs",
                        "/pdfium",
                        "/locales",
                        "/css",
                        "/js",
                        "/vendor",
                        "/samples",
                        "/og_images",
                        "/Login");
    }

    private static FakeHttpServletRequest request(String path, String acceptEncoding) {
        FakeHttpServletRequest request = new FakeHttpServletRequest("GET", path);
        if (acceptEncoding != null) {
            request.addHeader("Accept-Encoding", acceptEncoding);
        }
        return request;
    }

    private static FakeHttpServletResponse get(StaticResourceServer server, String path)
            throws IOException {
        FakeHttpServletResponse response = new FakeHttpServletResponse();
        if (!server.handle(request(path, null), response, path)) {
            response.setStatus(404);
        }
        return response;
    }

    @Nested
    @DisplayName("corsConfiguration")
    class AddCorsMappings {

        @Test
        @DisplayName("Tauri mode adds a mapping with Tauri origin patterns")
        void tauriModeBranch() {
            System.setProperty(TAURI_PROP, "true");
            when(applicationProperties.getSystem()).thenReturn(system);
            when(system.getCorsAllowedOrigins()).thenReturn(List.of());

            CorsConfiguration cors = config.corsConfiguration();

            assertThat(cors.getAllowedOriginPatterns())
                    .contains("tauri://localhost", "http://tauri.localhost");
        }

        @Test
        @DisplayName("uses configured origins and appends Tauri origins when present")
        void configuredOriginsBranch() {
            when(applicationProperties.getSystem()).thenReturn(system);
            when(system.getCorsAllowedOrigins())
                    .thenReturn(new java.util.ArrayList<>(List.of("https://app.example.com")));

            CorsConfiguration cors = config.corsConfiguration();

            assertThat(cors.getAllowedOriginPatterns())
                    .containsExactly(
                            "https://app.example.com",
                            "tauri://localhost",
                            "http://tauri.localhost",
                            "https://tauri.localhost");
        }

        @Test
        @DisplayName("configured origins keep an already-present Tauri origin unduplicated")
        void configuredOriginsAlreadyContainTauri() {
            when(applicationProperties.getSystem()).thenReturn(system);
            when(system.getCorsAllowedOrigins())
                    .thenReturn(
                            new java.util.ArrayList<>(
                                    List.of(
                                            "tauri://localhost",
                                            "http://tauri.localhost",
                                            "https://tauri.localhost")));

            CorsConfiguration cors = config.corsConfiguration();

            assertThat(cors.getAllowedOriginPatterns()).doesNotHaveDuplicates().hasSize(3);
        }

        @Test
        @DisplayName("default branch allows all origins when nothing configured")
        void defaultBranchAllowsAll() {
            when(applicationProperties.getSystem()).thenReturn(system);
            when(system.getCorsAllowedOrigins()).thenReturn(List.of());

            assertThat(config.corsConfiguration().getAllowedOriginPatterns()).containsExactly("*");
        }

        @Test
        @DisplayName("default branch also triggers when system is null")
        void defaultBranchWhenSystemNull() {
            lenient().when(applicationProperties.getSystem()).thenReturn(null);

            assertThat(config.corsConfiguration().getAllowedOriginPatterns()).containsExactly("*");
        }
    }

    @Nested
    @DisplayName("precompressed resources")
    class PreferredEncodingResourceResolverTest {

        @TempDir Path tempDir;

        private StaticResourceServer server;

        @BeforeEach
        void setUp() throws Exception {
            server = new StaticResourceServer(registrations(tempDir));
            Files.writeString(tempDir.resolve("app.js"), "plain");
        }

        @Test
        @DisplayName("prefers brotli when the client lists gzip first")
        void prefersBrotli() throws IOException {
            writeVariants();
            assertThat(resolve("gzip, deflate, br")).isEqualTo("br");
        }

        @Test
        @DisplayName("serves gzip when brotli is not accepted")
        void servesGzipWhenBrotliNotAccepted() throws IOException {
            writeVariants();
            assertThat(resolve("gzip, deflate")).isEqualTo("gzip");
        }

        @Test
        @DisplayName("falls back to gzip when the brotli sibling is missing")
        void fallsBackWhenBrotliSiblingMissing() throws IOException {
            Files.writeString(tempDir.resolve("app.js.gz"), "gz");
            assertThat(resolve("gzip, deflate, br")).isEqualTo("gzip");
        }

        @Test
        @DisplayName("serves the unencoded resource when no coding is accepted")
        void servesPlainWhenNoCodingAccepted() throws IOException {
            assertThat(resolve("identity")).isNull();
        }

        @Test
        @DisplayName("honors an explicit brotli refusal and serves gzip")
        void honorsExplicitBrotliRefusal() throws IOException {
            writeVariants();
            assertThat(resolve("br;q=0, gzip")).isEqualTo("gzip");
        }

        @Test
        @DisplayName("serves the unencoded resource when the only listed coding is refused")
        void servesPlainWhenOnlyListedCodingRefused() throws IOException {
            writeVariants();
            assertThat(resolve("br;q=0")).isNull();
        }

        @Test
        @DisplayName("treats an unparseable quality value as listed")
        void treatsInvalidQualityAsListed() throws IOException {
            writeVariants();
            assertThat(resolve("br;q=nope, gzip, br")).isEqualTo("br");
        }

        private void writeVariants() throws IOException {
            Files.writeString(tempDir.resolve("app.js.br"), "br");
            Files.writeString(tempDir.resolve("app.js.gz"), "gz");
        }

        /** Content-Encoding of the served resource, or null when it is unencoded. */
        private String resolve(String acceptEncoding) throws IOException {
            FakeHttpServletResponse response = new FakeHttpServletResponse();
            assertThat(server.handle(request("/app.js", acceptEncoding), response, "/app.js"))
                    .isTrue();
            assertThat(response.getStatus()).isEqualTo(200);
            return response.getHeader("Content-Encoding");
        }
    }
}
