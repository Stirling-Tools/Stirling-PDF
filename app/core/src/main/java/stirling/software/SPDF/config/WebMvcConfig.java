package stirling.software.SPDF.config;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import jakarta.enterprise.context.ApplicationScoped;

import lombok.RequiredArgsConstructor;

import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.web.CorsConfiguration;
import stirling.software.common.web.CacheControl;
import stirling.software.common.web.mvc.InterceptorRegistry;
import stirling.software.common.web.mvc.WebMvcConfigurer;
import stirling.software.common.web.resource.ResourceHandlerRegistry;

@ApplicationScoped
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

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(endpointInterceptor);
        registry.addInterceptor(pdfMetricsInterceptor);
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        String staticPath = "file:" + InstallationPathConfig.getStaticPath();

        // 1. Service worker and PWA metadata (never store)
        // Browsers revalidate SW bytes anyway; no-store is the safest for atomic updates.
        registry.addResourceHandler(
                        "/sw.js", "/manifest.json", "/site.webmanifest", "/browserconfig.xml")
                .addResourceLocations(staticPath, "classpath:/static/")
                .setCacheControl(CacheControl.noStore())
                .precompressed();

        // 2. Vite fingerprinted assets (immutable)
        // These already have content hashes in filenames (e.g. index-ChAS4tCC.js)
        registry.addResourceHandler("/assets/**")
                .addResourceLocations(staticPath + "assets/", "classpath:/static/assets/")
                .setCacheControl(IMMUTABLE_ONE_YEAR)
                .precompressed();

        // 3. Media and fonts (stable names, revalidated)
        // The fallback faces ship inside the JAR under names that never change,
        // so a one-year immutable policy would strand a browser on one release's
        // bytes. A day of freshness plus SWR keeps repeat opens cheap without
        // pinning an update.
        registry.addResourceHandler("/images/**")
                .addResourceLocations(staticPath + "images/", "classpath:/static/images/")
                .setCacheControl(STABLE_ONE_DAY)
                .precompressed();
        registry.addResourceHandler("/fonts/**")
                .addResourceLocations("classpath:/static/fonts/")
                .setCacheControl(STABLE_ONE_DAY)
                .precompressed();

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
                .precompressed();
        for (String folder : BRANDING_FOLDERS) {
            registry.addResourceHandler("/" + folder + "/**")
                    .addResourceLocations(
                            staticPath + folder + "/", "classpath:/static/" + folder + "/")
                    .setCacheControl(STABLE_ONE_DAY)
                    .precompressed();
        }

        // 5. Catch-all (SPA fallback)
        // Must check with server to ensure index.html is always fresh.
        registry.addResourceHandler("/**")
                .addResourceLocations(staticPath, "classpath:/static/")
                .setCacheControl(NO_CACHE)
                .bundledOnlyFolder(PRIVATE_FONTS_FOLDER)
                .precompressed();
    }

    /** Spring MVC's CORS mapping for {@code /**}; applied by {@link MvcCorsFilter}. */
    public CorsConfiguration corsConfiguration() {
        // Check if running in Tauri mode
        boolean isTauriMode =
                Boolean.parseBoolean(System.getProperty("STIRLING_PDF_TAURI_MODE", "false"));

        // Check if user has configured custom origins
        boolean hasConfiguredOrigins =
                applicationProperties.getSystem() != null
                        && applicationProperties.getSystem().getCorsAllowedOrigins() != null
                        && !applicationProperties.getSystem().getCorsAllowedOrigins().isEmpty();

        List<String> origins;
        if (isTauriMode) {
            // Tauri v1 uses tauri://localhost, v2 uses http(s)://tauri.localhost
            logger.info("Tauri mode detected - enabling CORS for Tauri protocols (v1 and v2)");
            origins =
                    List.of(
                            "http://localhost:*",
                            "https://localhost:*",
                            "tauri://*",
                            "tauri://localhost",
                            "http://tauri.localhost",
                            "https://tauri.localhost");
        } else if (hasConfiguredOrigins) {
            logger.info(
                    "Configuring CORS with allowed origins: {}",
                    applicationProperties.getSystem().getCorsAllowedOrigins());
            // Always include Tauri origins for desktop app compatibility
            List<String> allOrigins =
                    new ArrayList<>(applicationProperties.getSystem().getCorsAllowedOrigins());
            for (String tauri :
                    List.of(
                            "tauri://localhost",
                            "http://tauri.localhost",
                            "https://tauri.localhost")) {
                if (!allOrigins.contains(tauri)) {
                    allOrigins.add(tauri);
                }
            }
            origins = allOrigins;
        } else {
            logger.debug(
                    "No CORS allowed origins configured in settings.yml"
                            + " (system.corsAllowedOrigins); WebMvcConfig allowing all origins.");
            origins = List.of("*");
        }

        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOriginPatterns(origins);
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(
                List.of(
                        "Authorization",
                        "Content-Type",
                        "X-Requested-With",
                        "Accept",
                        "Origin",
                        "X-API-KEY",
                        "X-CSRF-TOKEN",
                        "X-XSRF-TOKEN",
                        "X-Browser-Id"));
        config.setExposedHeaders(
                List.of(
                        "WWW-Authenticate",
                        "X-Total-Count",
                        "X-Page-Number",
                        "X-Page-Size",
                        "Content-Disposition",
                        "Content-Type",
                        "X-Stirling-Skipped-Field-Edits",
                        "X-Stirling-Skipped-Field-Edits-Total",
                        "X-Stirling-Detected-Fields"));
        config.setAllowCredentials(true);
        config.setMaxAge(3600L);
        return config;
    }
}
