package stirling.software.SPDF.config;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.CorsRegistration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.EncodedResourceResolver;
import org.springframework.web.servlet.resource.HttpResource;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;
import org.springframework.web.servlet.resource.ResourceResolver;
import org.springframework.web.servlet.resource.ResourceResolverChain;
import org.springframework.web.util.UriUtils;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.RequiredArgsConstructor;

import stirling.software.common.model.ApplicationProperties;

@Configuration
@RequiredArgsConstructor
public class WebMvcConfig implements WebMvcConfigurer {

    private final EndpointInterceptor endpointInterceptor;
    private final PdfMetricsInterceptor pdfMetricsInterceptor;
    private final ApplicationProperties applicationProperties;

    private static final Logger logger = LoggerFactory.getLogger(WebMvcConfig.class);

    private static final CacheControl NO_CACHE = CacheControl.noCache();
    private static final CacheControl IMMUTABLE_ONE_YEAR =
            CacheControl.maxAge(365, TimeUnit.DAYS).cachePublic().immutable();
    // For resources whose names are stable across releases (no content hash):
    // a day of freshness so repeat opens are a cheap conditional request, plus
    // stale-while-revalidate so a shared cache can still answer instantly.
    private static final CacheControl STABLE_ONE_DAY =
            CacheControl.maxAge(Duration.ofDays(1))
                    .cachePublic()
                    .staleWhileRevalidate(Duration.ofDays(7));
    private static final List<String> BRANDING_FOLDERS =
            List.of(
                    "icons",
                    "modern-logo",
                    "pdfjs",
                    "pdfium",
                    "locales",
                    "css",
                    "js",
                    "vendor",
                    "samples",
                    "og_images",
                    "Login");
    private static final String PRIVATE_FONTS_FOLDER = "fonts";
    private static final int MAX_DECODE_PASSES = 4;
    private static final String[] TAURI_ORIGIN_PATTERNS = {
        "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"
    };
    private static final String[] TAURI_LOCAL_ORIGIN_PATTERNS = {
        "http://localhost:*",
        "https://localhost:*",
        "tauri://*",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost"
    };

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(endpointInterceptor);
        registry.addInterceptor(pdfMetricsInterceptor);
        registry.addInterceptor(new VaryAcceptEncodingInterceptor());
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        String staticPath =
                "file:"
                        + stirling.software.common.configuration.InstallationPathConfig
                                .getStaticPath();

        // 1. Service worker and PWA metadata (never store)
        // Browsers revalidate SW bytes anyway; no-store is the safest for atomic updates.
        registry.addResourceHandler(
                        "/sw.js", "/manifest.json", "/site.webmanifest", "/browserconfig.xml")
                .addResourceLocations(staticPath, "classpath:/static/")
                .setCacheControl(CacheControl.noStore())
                .resourceChain(true)
                .addResolver(new PreferredEncodingResourceResolver());

        // 2. Vite fingerprinted assets (immutable)
        // These already have content hashes in filenames (e.g. index-ChAS4tCC.js)
        registry.addResourceHandler("/assets/**")
                .addResourceLocations(staticPath + "assets/", "classpath:/static/assets/")
                .setCacheControl(IMMUTABLE_ONE_YEAR)
                .resourceChain(true)
                .addResolver(new PreferredEncodingResourceResolver());

        // 3. Media and fonts (stable names, revalidated)
        // The fallback faces ship inside the JAR under names that never change,
        // so a one-year immutable policy would strand a browser on one release's
        // bytes. A day of freshness plus SWR keeps repeat opens cheap without
        // pinning an update.
        registry.addResourceHandler("/images/**")
                .addResourceLocations(staticPath + "images/", "classpath:/static/images/")
                .setCacheControl(STABLE_ONE_DAY)
                .resourceChain(true)
                .addResolver(new PreferredEncodingResourceResolver());
        registry.addResourceHandler("/fonts/**")
                .addResourceLocations("classpath:/static/fonts/")
                .setCacheControl(STABLE_ONE_DAY)
                .resourceChain(true)
                .addResolver(new PreferredEncodingResourceResolver());

        // 4. Branding and stable non-fingerprinted assets (1 day + SWR)
        // Use stale-while-revalidate to improve perceived performance.
        registry.addResourceHandler(
                        "/favicon.*",
                        "/apple-touch-icon.png",
                        "/android-chrome-*.png",
                        "/mstile-*.png",
                        "/safari-pinned-tab.svg",
                        "/3rdPartyLicenses.json")
                .addResourceLocations(staticPath, "classpath:/static/")
                .setCacheControl(STABLE_ONE_DAY)
                .resourceChain(true)
                .addResolver(new PreferredEncodingResourceResolver());
        for (String folder : BRANDING_FOLDERS) {
            registry.addResourceHandler("/" + folder + "/**")
                    .addResourceLocations(
                            staticPath + folder + "/", "classpath:/static/" + folder + "/")
                    .setCacheControl(STABLE_ONE_DAY)
                    .resourceChain(true)
                    .addResolver(new PreferredEncodingResourceResolver());
        }

        // 5. Catch-all (SPA fallback)
        // Must check with server to ensure index.html is always fresh.
        registry.addResourceHandler("/**")
                .addResourceLocations(staticPath, "classpath:/static/")
                .setCacheControl(NO_CACHE)
                .resourceChain(true)
                .addResolver(new BundledOnlyFolderResolver(PRIVATE_FONTS_FOLDER))
                .addResolver(new PreferredEncodingResourceResolver());
    }

    /**
     * Serves the smallest precompressed variant the client accepts, in server preference order
     * (brotli before gzip). The framework resolver walks the client's Accept-Encoding in the order
     * sent, and browsers list gzip before br, so the brotli siblings were never selected (Spring
     * Framework #37210). This applies the preference upstream is adopting in #37213 by asking a
     * single-coding resolver per coding; remove it when the pinned Spring version carries the fix.
     * Quality factors do not reorder, matching the upstream behavior. The one exception is an
     * explicit refusal (q=0, RFC 9110 section 12.5.3): a client that forbids a coding must get the
     * next acceptable variant, never the forbidden bytes.
     *
     * <p>Hazard: the resource chain caches resolved resources under the accepted coding set and,
     * like this resolver, ignores quality values, so a refusal is honored on the first resolve of
     * that set and can be missed on a later request whose header reduces to the same set. Real
     * browsers only ever list brotli and gzip as acceptable, so this needs a hand-crafted request
     * to trigger.
     */
    static final class PreferredEncodingResourceResolver implements ResourceResolver {

        private record Coding(String name, EncodedResourceResolver resolver) {}

        private final List<Coding> codings;

        PreferredEncodingResourceResolver() {
            this.codings =
                    Stream.of("br", "gzip")
                            .map(
                                    name -> {
                                        EncodedResourceResolver resolver =
                                                new EncodedResourceResolver();
                                        resolver.setContentCodings(List.of(name));
                                        return new Coding(name, resolver);
                                    })
                            .toList();
        }

        @Override
        public Resource resolveResource(
                HttpServletRequest request,
                String requestPath,
                List<? extends Resource> locations,
                ResourceResolverChain chain) {
            if (request != null) {
                for (Coding coding : this.codings) {
                    if (!accepts(request, coding.name())) {
                        continue;
                    }
                    Resource resolved =
                            coding.resolver()
                                    .resolveResource(request, requestPath, locations, chain);
                    if (isEncodedWith(resolved, coding.name())) {
                        return withoutVary(resolved);
                    }
                }
            }
            return chain.resolveResource(request, requestPath, locations);
        }

        @Override
        public String resolveUrlPath(
                String resourcePath,
                List<? extends Resource> locations,
                ResourceResolverChain chain) {
            return chain.resolveUrlPath(resourcePath, locations);
        }

        private static Resource withoutVary(Resource resource) {
            if (!(resource instanceof HttpResource httpResource)) {
                return resource;
            }
            HttpHeaders headers = new HttpHeaders();
            httpResource
                    .getResponseHeaders()
                    .forEach(
                            (name, values) -> {
                                if (!HttpHeaders.VARY.equalsIgnoreCase(name)) {
                                    headers.addAll(name, values);
                                }
                            });
            return new ResponseHeadersResource(resource, headers);
        }

        private static boolean accepts(HttpServletRequest request, String coding) {
            String header = request.getHeader(HttpHeaders.ACCEPT_ENCODING);
            if (header == null) {
                return false;
            }
            for (String token : header.toLowerCase(Locale.ROOT).split(",")) {
                String[] parts = token.split(";");
                if (!parts[0].trim().equals(coding)) {
                    continue;
                }
                // "br;q=0" lists the coding only to forbid it. A missing or
                // unparseable qvalue keeps the historic lenient behavior.
                boolean refused = false;
                for (int i = 1; i < parts.length; i++) {
                    String param = parts[i].trim();
                    if (param.startsWith("q=")) {
                        try {
                            refused = Double.parseDouble(param.substring(2).trim()) == 0;
                        } catch (NumberFormatException e) {
                            // Invalid qvalue is not a refusal; stay lenient.
                        }
                        break;
                    }
                }
                if (!refused) {
                    return true;
                }
            }
            return false;
        }

        private static boolean isEncodedWith(Resource resource, String coding) {
            return resource instanceof HttpResource httpResource
                    && coding.equals(
                            httpResource
                                    .getResponseHeaders()
                                    .getFirst(HttpHeaders.CONTENT_ENCODING));
        }
    }

    /**
     * Adds {@code Vary: Accept-Encoding} to static responses without replacing the Vary values CORS
     * adds ({@code Origin}, request-method and request-header variations).
     */
    private static final class VaryAcceptEncodingInterceptor implements HandlerInterceptor {
        @Override
        public boolean preHandle(
                HttpServletRequest request, HttpServletResponse response, Object handler) {
            if (handler instanceof ResourceHttpRequestHandler) {
                response.addHeader(HttpHeaders.VARY, HttpHeaders.ACCEPT_ENCODING);
            }
            return true;
        }
    }

    /** Applies response headers after stripping Vary, which the interceptor owns. */
    private static final class ResponseHeadersResource extends AbstractResource
            implements HttpResource {

        private final Resource delegate;
        private final HttpHeaders headers;

        ResponseHeadersResource(Resource delegate, HttpHeaders headers) {
            this.delegate = delegate;
            this.headers = headers;
        }

        @Override
        public HttpHeaders getResponseHeaders() {
            return headers;
        }

        @Override
        public boolean exists() {
            return delegate.exists();
        }

        @Override
        public boolean isReadable() {
            return delegate.isReadable();
        }

        @Override
        public boolean isOpen() {
            return delegate.isOpen();
        }

        @Override
        public URL getURL() throws IOException {
            return delegate.getURL();
        }

        @Override
        public URI getURI() throws IOException {
            return delegate.getURI();
        }

        @Override
        public File getFile() throws IOException {
            return delegate.getFile();
        }

        @Override
        public long contentLength() throws IOException {
            return delegate.contentLength();
        }

        @Override
        public long lastModified() throws IOException {
            return delegate.lastModified();
        }

        @Override
        public Resource createRelative(String relativePath) throws IOException {
            return delegate.createRelative(relativePath);
        }

        @Override
        public String getFilename() {
            return delegate.getFilename();
        }

        @Override
        public String getDescription() {
            return delegate.getDescription();
        }

        @Override
        public InputStream getInputStream() throws IOException {
            return delegate.getInputStream();
        }
    }

    /**
     * Restricts one top-level folder on the catch-all handler to classpath locations, so files an
     * operator drops into the custom static directory under that name are never served publicly.
     *
     * <p>The folder is matched however the filesystem might resolve it: case-insensitively, after
     * up to {@link #MAX_DECODE_PASSES} rounds of percent-decoding, with either separator, and with
     * Windows stream suffixes and trailing dots or spaces stripped. A path that cannot be fully
     * decoded is treated as targeting the folder.
     *
     * <p>Hazard: this is the only guard for spellings the {@code /fonts/**} handler does not match,
     * so the two must name the same folder.
     */
    static final class BundledOnlyFolderResolver implements ResourceResolver {

        private final String folder;

        BundledOnlyFolderResolver(String folder) {
            this.folder = folder.toLowerCase(Locale.ROOT);
        }

        @Override
        public Resource resolveResource(
                HttpServletRequest request,
                String requestPath,
                List<? extends Resource> locations,
                ResourceResolverChain chain) {
            return chain.resolveResource(
                    request, requestPath, allowedLocations(requestPath, locations));
        }

        @Override
        public String resolveUrlPath(
                String resourcePath,
                List<? extends Resource> locations,
                ResourceResolverChain chain) {
            return chain.resolveUrlPath(resourcePath, allowedLocations(resourcePath, locations));
        }

        List<? extends Resource> allowedLocations(String path, List<? extends Resource> locations) {
            if (!targetsFolder(path)) {
                return locations;
            }
            return locations.stream()
                    .filter(location -> location instanceof ClassPathResource)
                    .toList();
        }

        boolean targetsFolder(String path) {
            if (path == null) {
                return false;
            }
            String decoded = fullyDecoded(path);
            if (decoded == null) {
                return true;
            }
            for (String segment : decoded.split("[/\\\\]")) {
                String name = windowsName(segment);
                if (!name.isEmpty()) {
                    return name.toLowerCase(Locale.ROOT).equals(folder);
                }
            }
            return false;
        }

        private static String fullyDecoded(String path) {
            String current = path;
            for (int pass = 0; pass < MAX_DECODE_PASSES; pass++) {
                String next;
                try {
                    next = UriUtils.decode(current, StandardCharsets.UTF_8);
                } catch (IllegalArgumentException e) {
                    return null;
                }
                if (next.equals(current)) {
                    return current;
                }
                current = next;
            }
            return null;
        }

        private static String windowsName(String segment) {
            int stream = segment.indexOf(':');
            String name = stream >= 0 ? segment.substring(0, stream) : segment;
            int end = name.length();
            while (end > 0 && (name.charAt(end - 1) == '.' || name.charAt(end - 1) == ' ')) {
                end--;
            }
            return name.substring(0, end);
        }
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        // Check if running in Tauri mode
        boolean isTauriMode =
                Boolean.parseBoolean(System.getProperty("STIRLING_PDF_TAURI_MODE", "false"));

        // Check if user has configured custom origins
        var system = applicationProperties.getSystem();
        List<String> configuredOrigins = system == null ? null : system.getCorsAllowedOrigins();
        boolean hasConfiguredOrigins = configuredOrigins != null && !configuredOrigins.isEmpty();

        if (isTauriMode) {
            // Tauri desktop app talks to its own loopback backend.
            logger.info("Tauri mode detected - enabling CORS for Tauri protocols (v1 and v2)");
            configureCors(registry.addMapping("/**"), TAURI_LOCAL_ORIGIN_PATTERNS);
        } else if (hasConfiguredOrigins) {
            logger.info("Configuring CORS with allowed origins: {}", configuredOrigins);
            // Desktop webviews read public fonts from a connected server; allow
            // Tauri origins only on that public route, not on operator APIs.
            List<String> fontOrigins = new ArrayList<>(configuredOrigins);
            for (String tauriOrigin : TAURI_ORIGIN_PATTERNS) {
                if (!fontOrigins.contains(tauriOrigin)) {
                    fontOrigins.add(tauriOrigin);
                }
            }
            configureCors(registry.addMapping("/fonts/**"), fontOrigins.toArray(String[]::new));
            configureCors(registry.addMapping("/**"), configuredOrigins.toArray(String[]::new));
        } else {
            // Default to allowing all origins when nothing is configured
            logger.debug(
                    "No CORS allowed origins configured in settings.yml"
                            + " (system.corsAllowedOrigins); WebMvcConfig allowing all origins.");
            configureCors(registry.addMapping("/**"), new String[] {"*"});
        }
    }

    private static void configureCors(
            CorsRegistration registration, String[] allowedOriginPatterns) {
        registration
                .allowedOriginPatterns(allowedOriginPatterns)
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders(
                        "Authorization",
                        "Content-Type",
                        "X-Requested-With",
                        "Accept",
                        "Origin",
                        "X-API-KEY",
                        "X-CSRF-TOKEN",
                        "X-XSRF-TOKEN",
                        "X-Browser-Id")
                .exposedHeaders(
                        "WWW-Authenticate",
                        "X-Total-Count",
                        "X-Page-Number",
                        "X-Page-Size",
                        "Content-Disposition",
                        "Content-Type",
                        "X-Stirling-Skipped-Field-Edits",
                        "X-Stirling-Skipped-Field-Edits-Total",
                        "X-Stirling-Detected-Fields")
                .allowCredentials(true)
                .maxAge(3600);
    }
}
