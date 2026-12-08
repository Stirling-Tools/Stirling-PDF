package stirling.software.SPDF.controller.api;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.stream.Stream;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.enterprise.inject.Instance;
import jakarta.ws.rs.GET;

import lombok.Data;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.Dependency;
import stirling.software.SPDF.model.SignatureFile;
import stirling.software.SPDF.service.SharedSignatureService;
import stirling.software.SPDF.util.NativeLicenseLoader;
import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.io.ClassPathResource;
import stirling.software.common.io.Resource;
import stirling.software.common.io.ResourceLoader;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.common.util.Beans;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.web.ResponseEntity;

import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Slf4j
@jakarta.ws.rs.Path("/api/v1/ui-data")
@Tag(
        name = "UI Data",
        description =
                """
                User interface data services for dynamic frontend applications and user experience customization.

                This endpoint group provides data services for frontend applications to render personalized
                interfaces and deliver optimized experiences based on system configuration.

                Common use cases:
                • Dynamic UI customization, multi-language support, and feature configuration
                • Real-time status delivery, corporate branding, and mobile optimization
                • Progressive web application (PWA) configuration

                Business applications:
                • Brand customization, user experience optimization, and accessibility compliance
                • Multi-tenant customization, training support, and performance optimization

                Operational scenarios:
                • Frontend deployment, UI A/B testing, and system integration
                • Mobile synchronization and offline capability enhancement

                Target users: Frontend developers, UI/UX designers, and organizations requiring
                customizable user interfaces and optimized user experiences.
                """)
public class UIDataController {

    private final ApplicationProperties applicationProperties;
    private final SharedSignatureService signatureService;
    private final UserServiceInterface userService;
    private final ResourceLoader resourceLoader;
    private final RuntimePathConfig runtimePathConfig;
    private final ObjectMapper objectMapper;

    public UIDataController(
            ApplicationProperties applicationProperties,
            SharedSignatureService signatureService,
            Instance<UserServiceInterface> userService,
            ResourceLoader resourceLoader,
            RuntimePathConfig runtimePathConfig,
            ObjectMapper objectMapper) {
        this.applicationProperties = applicationProperties;
        this.signatureService = signatureService;
        this.userService = Beans.getIfAvailable(userService);
        this.resourceLoader = resourceLoader;
        this.runtimePathConfig = runtimePathConfig;
        this.objectMapper = objectMapper;
    }

    @GET
    @jakarta.ws.rs.Path("/footer-info")
    @Operation(summary = "Get public footer configuration data")
    public ResponseEntity<FooterData> getFooterData() {
        FooterData data = new FooterData();
        data.setAnalyticsEnabled(applicationProperties.getSystem().getEnableAnalytics());
        data.setTermsAndConditions(applicationProperties.getLegal().getTermsAndConditions());
        data.setPrivacyPolicy(applicationProperties.getLegal().getPrivacyPolicy());
        data.setAccessibilityStatement(
                applicationProperties.getLegal().getAccessibilityStatement());
        data.setCookiePolicy(applicationProperties.getLegal().getCookiePolicy());
        data.setImpressum(applicationProperties.getLegal().getImpressum());

        return ResponseEntity.ok(data);
    }

    @GET
    @jakarta.ws.rs.Path("/home")
    @Operation(summary = "Get home page data")
    public ResponseEntity<HomeData> getHomeData() {
        String showSurvey = System.getenv("SHOW_SURVEY");
        boolean showSurveyValue = showSurvey == null || "true".equalsIgnoreCase(showSurvey);

        HomeData data = new HomeData();
        data.setShowSurveyFromDocker(showSurveyValue);

        return ResponseEntity.ok(data);
    }

    @GET
    @jakarta.ws.rs.Path("/licenses")
    @Operation(summary = "Get third-party licenses data")
    public ResponseEntity<LicensesData> getLicensesData() {
        LicensesData data = new LicensesData();
        List<Dependency> combined = new ArrayList<>();
        try {
            Resource resource = new ClassPathResource("static/3rdPartyLicenses.json");
            try (InputStream is = resource.getInputStream()) {
                Map<String, List<Dependency>> licenseData =
                        objectMapper.readValue(
                                is, new TypeReference<Map<String, List<Dependency>>>() {});
                // A report containing JSON null parses without error but yields no map.
                if (licenseData != null) {
                    List<Dependency> dependencies = licenseData.get("dependencies");
                    if (dependencies != null) {
                        combined.addAll(dependencies);
                    }
                }
            }
        } catch (IOException | JacksonException e) {
            // Jackson 3 reports malformed JSON with an unchecked JacksonException,
            // which must not suppress the native notices loaded below.
            log.error("Failed to load licenses data", e);
        }
        try {
            // Resource discovery follows the thread context loader, which hosted
            // runtimes and tests both control.
            combined.addAll(
                    NativeLicenseLoader.loadNativeLicenses(
                            Thread.currentThread().getContextClassLoader()));
        } catch (RuntimeException e) {
            log.warn("Unable to load JPDFium native licenses", e);
        }
        data.setDependencies(combined);

        return ResponseEntity.ok(data);
    }

    @GET
    @jakarta.ws.rs.Path("/pipeline")
    @Operation(summary = "Get pipeline configuration data")
    public ResponseEntity<PipelineData> getPipelineData() {
        PipelineData data = new PipelineData();
        List<String> pipelineConfigs = new ArrayList<>();
        List<Map<String, String>> pipelineConfigsWithNames = new ArrayList<>();

        if (new java.io.File(runtimePathConfig.getPipelineDefaultWebUiConfigs()).exists()) {
            try (Stream<Path> paths =
                    Files.walk(Path.of(runtimePathConfig.getPipelineDefaultWebUiConfigs()))) {
                List<Path> jsonFiles =
                        paths.filter(Files::isRegularFile)
                                .filter(p -> p.toString().endsWith(".json"))
                                .toList();

                for (Path jsonFile : jsonFiles) {
                    String content = Files.readString(jsonFile, StandardCharsets.UTF_8);
                    pipelineConfigs.add(content);
                }

                for (int i = 0; i < jsonFiles.size(); i++) {
                    String config = pipelineConfigs.get(i);
                    Map<String, Object> jsonContent =
                            objectMapper.readValue(
                                    config, new TypeReference<Map<String, Object>>() {});
                    String name = (String) jsonContent.get("name");
                    if (name == null || name.isEmpty()) {
                        String filename = jsonFiles.get(i).getFileName().toString();
                        name = filename.substring(0, filename.lastIndexOf('.'));
                    }
                    Map<String, String> configWithName = new HashMap<>();
                    configWithName.put("json", config);
                    configWithName.put("name", name);
                    pipelineConfigsWithNames.add(configWithName);
                }
            } catch (IOException e) {
                log.error("Failed to load pipeline configs", e);
            }
        }

        if (pipelineConfigsWithNames.isEmpty()) {
            Map<String, String> configWithName = new HashMap<>();
            configWithName.put("json", "");
            configWithName.put("name", "No preloaded configs found");
            pipelineConfigsWithNames.add(configWithName);
        }

        data.setPipelineConfigsWithNames(pipelineConfigsWithNames);
        data.setPipelineConfigs(pipelineConfigs);

        return ResponseEntity.ok(data);
    }

    @GET
    @jakarta.ws.rs.Path("/sign")
    @Operation(summary = "Get signature form data")
    public ResponseEntity<SignData> getSignData() {
        String username = "";
        if (userService != null) {
            username = userService.getCurrentUsername();
        }

        List<SignatureFile> signatures = signatureService.getAvailableSignatures(username);
        List<FontResource> fonts = getFontNames();

        SignData data = new SignData();
        data.setSignatures(signatures);
        data.setFonts(fonts);

        return ResponseEntity.ok(data);
    }

    @GET
    @jakarta.ws.rs.Path("/ocr-pdf")
    @Operation(summary = "Get OCR PDF data")
    public ResponseEntity<OcrData> getOcrPdfData() {
        List<String> languages = getAvailableTesseractLanguages();

        OcrData data = new OcrData();
        data.setLanguages(languages);

        return ResponseEntity.ok(data);
    }

    private List<String> getAvailableTesseractLanguages() {
        String tessdataDir = runtimePathConfig.getTessDataPath();
        java.io.File[] files = new java.io.File(tessdataDir).listFiles();
        if (files == null) {
            return Collections.emptyList();
        }
        return Arrays.stream(files)
                .filter(file -> file.getName().endsWith(".traineddata"))
                .map(file -> file.getName().replace(".traineddata", ""))
                .filter(lang -> !"osd".equalsIgnoreCase(lang))
                .sorted()
                .toList();
    }

    private List<FontResource> getFontNames() {
        List<FontResource> fontNames = new ArrayList<>();
        fontNames.addAll(getFontNamesFromLocation("classpath:static/fonts/*.woff2"));
        fontNames.addAll(
                getFontNamesFromLocation(
                        "file:"
                                + InstallationPathConfig.getStaticPath()
                                + "fonts"
                                + java.io.File.separator
                                + "*"));
        return fontNames;
    }

    private List<FontResource> getFontNamesFromLocation(String locationPattern) {
        try {
            Resource[] resources =
                    GeneralUtils.getResourcesFromLocationPattern(locationPattern, resourceLoader);
            return Arrays.stream(resources)
                    .map(
                            resource -> {
                                try {
                                    String filename = resource.getFilename();
                                    if (filename != null) {
                                        int lastDotIndex = filename.lastIndexOf('.');
                                        if (lastDotIndex != -1) {
                                            String name = filename.substring(0, lastDotIndex);
                                            String extension = filename.substring(lastDotIndex + 1);
                                            return new FontResource(name, extension);
                                        }
                                    }
                                    return null;
                                } catch (Exception e) {
                                    throw ExceptionUtils.createRuntimeException(
                                            "error.fontLoadingFailed",
                                            "Error processing font file",
                                            e);
                                }
                            })
                    .filter(Objects::nonNull)
                    .toList();
        } catch (Exception e) {
            throw ExceptionUtils.createRuntimeException(
                    "error.fontDirectoryReadFailed", "Failed to read font directory", e);
        }
    }

    // Data classes
    @Data
    public static class FooterData {
        private Boolean analyticsEnabled;
        private String termsAndConditions;
        private String privacyPolicy;
        private String accessibilityStatement;
        private String cookiePolicy;
        private String impressum;
    }

    @Data
    public static class HomeData {
        private boolean showSurveyFromDocker;
    }

    @Data
    public static class LicensesData {
        private List<Dependency> dependencies;
    }

    @Data
    public static class PipelineData {
        private List<Map<String, String>> pipelineConfigsWithNames;
        private List<String> pipelineConfigs;
    }

    @Data
    public static class SignData {
        private List<SignatureFile> signatures;
        private List<FontResource> fonts;
    }

    @Data
    public static class OcrData {
        private List<String> languages;
    }

    @Data
    public static class FontResource {
        private String name;
        private String extension;
        private String type;

        public FontResource(String name, String extension) {
            this.name = name;
            this.extension = extension;
            this.type = getFormatFromExtension(extension);
        }

        private static String getFormatFromExtension(String extension) {
            return switch (extension) {
                case "ttf" -> "truetype";
                case "woff" -> "woff";
                case "woff2" -> "woff2";
                case "eot" -> "embedded-opentype";
                case "svg" -> "svg";
                default -> "";
            };
        }
    }
}
