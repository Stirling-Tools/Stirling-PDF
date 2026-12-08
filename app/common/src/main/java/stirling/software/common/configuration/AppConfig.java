package stirling.software.common.configuration;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Properties;
import java.util.function.Predicate;
import java.util.stream.Stream;

import org.eclipse.microprofile.config.Config;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import io.quarkus.arc.properties.UnlessBuildProperty;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.context.Dependent;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Named;

import lombok.Getter;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.io.ClassPathResource;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;

@Slf4j
@ApplicationScoped
public class AppConfig {

    private final Config config;

    private final ApplicationProperties applicationProperties;

    /** Public context path, e.g. {@code /} or {@code /pdf}; set by {@code SYSTEM_ROOTURIPATH}. */
    @Getter private final String contextPath;

    @Getter private final String serverPort;

    public AppConfig(
            Config config,
            ApplicationProperties applicationProperties,
            @ConfigProperty(name = "server.servlet.context-path", defaultValue = "/")
                    String contextPath,
            @ConfigProperty(name = "quarkus.http.port", defaultValue = "8080") String serverPort) {
        this.config = config;
        this.applicationProperties = applicationProperties;
        this.contextPath = contextPath;
        this.serverPort = serverPort;
    }

    /**
     * Get the backend URL from system configuration. Falls back to http://localhost if not
     * configured.
     *
     * @return The backend base URL for SAML/OAuth/API callbacks
     */
    public String getBackendUrl() {
        String backendUrl = applicationProperties.getSystem().getBackendUrl();
        return (backendUrl != null && !backendUrl.isBlank()) ? backendUrl : "http://localhost";
    }

    @Produces
    @Named("v2Enabled")
    public boolean v2Enabled() {
        return config.getOptionalValue("v2", Boolean.class).orElse(false);
    }

    @Produces
    @Named("loginEnabled")
    public boolean loginEnabled() {
        return applicationProperties.getSecurity().isEnableLogin();
    }

    @Produces
    @Named("appName")
    public String appName() {
        return "Stirling PDF";
    }

    @Produces
    @Named("appVersion")
    public String appVersion() {
        Resource resource = new ClassPathResource("version.properties");
        Properties props = new Properties();
        try {
            props.load(resource.getInputStream());
            return props.getProperty("version");
        } catch (IOException e) {
            log.error("exception", e);
        }
        return "0.0.0";
    }

    @Produces
    @Named("homeText")
    public String homeText() {
        return "null";
    }

    @Produces
    @Named("languages")
    public List<String> languages() {
        return applicationProperties.getUi().getLanguages();
    }

    @Produces
    @Named("contextPath")
    public String contextPathBean() {
        return contextPath;
    }

    @Produces
    @Named("navBarText")
    public String navBarText() {
        String navBar = applicationProperties.getUi().getAppNameNavbar();
        return (navBar != null) ? navBar : "Stirling PDF";
    }

    @Produces
    @Named("enableAlphaFunctionality")
    public boolean enableAlphaFunctionality() {
        return applicationProperties.getSystem().isEnableAlphaFunctionality();
    }

    @Produces
    @Named("rateLimit")
    public boolean rateLimit() {
        String rateLimit = System.getProperty("rateLimit");
        if (rateLimit == null) rateLimit = System.getenv("rateLimit");
        return Boolean.parseBoolean(rateLimit);
    }

    @Produces
    @Named("RunningInDocker")
    public boolean runningInDocker() {
        return Files.exists(Path.of("/.dockerenv"));
    }

    @Produces
    @Named("configDirMounted")
    public boolean isRunningInDockerWithConfig() {
        Path dockerEnv = Path.of("/.dockerenv");
        // default to true if not docker
        if (!Files.exists(dockerEnv)) {
            return true;
        }
        Path mountInfo = Path.of("/proc/1/mountinfo");
        // this should always exist, if not some unknown use case
        if (!Files.exists(mountInfo)) {
            return true;
        }
        try (Stream<String> lines = Files.lines(mountInfo)) {
            return lines.anyMatch(line -> line.contains(" /configs "));
        } catch (IOException e) {
            return false;
        }
    }

    @Produces
    @Named("activeSecurity")
    public boolean missingActiveSecurity() {
        try {
            Class.forName(
                    "stirling.software.proprietary.security.configuration.SecurityConfiguration",
                    false,
                    this.getClass().getClassLoader());
            return true;
        } catch (ClassNotFoundException e) {
            return false;
        }
    }

    @Produces
    @Named("directoryFilter")
    public Predicate<Path> processOnlyFiles() {
        return path -> {
            if (Files.isDirectory(path)) {
                return !path.toString().contains("processing");
            } else {
                return true;
            }
        };
    }

    @Produces
    @Named("termsAndConditions")
    public String termsAndConditions() {
        return applicationProperties.getLegal().getTermsAndConditions();
    }

    @Produces
    @Named("privacyPolicy")
    public String privacyPolicy() {
        return applicationProperties.getLegal().getPrivacyPolicy();
    }

    @Produces
    @Named("cookiePolicy")
    public String cookiePolicy() {
        return applicationProperties.getLegal().getCookiePolicy();
    }

    @Produces
    @Named("impressum")
    public String impressum() {
        return applicationProperties.getLegal().getImpressum();
    }

    @Produces
    @Named("accessibilityStatement")
    public String accessibilityStatement() {
        return applicationProperties.getLegal().getAccessibilityStatement();
    }

    @Produces
    @Dependent
    @Named("analyticsPrompt")
    public boolean analyticsPrompt() {
        return applicationProperties.getSystem().getEnableAnalytics() == null;
    }

    @Produces
    @Dependent
    @Named("analyticsEnabled")
    public boolean analyticsEnabled() {
        if (applicationProperties.getPremium().isEnabled()) return true;
        return applicationProperties.getSystem().isAnalyticsEnabled();
    }

    @Produces
    @Named("StirlingPDFLabel")
    public String stirlingPDFLabel() {
        return "Stirling-PDF" + " v" + appVersion();
    }

    @Produces
    @Named("UUID")
    public String uuid() {
        return applicationProperties.getAutomaticallyGenerated().getUUID();
    }

    @Produces
    @UnlessBuildProperty(
            name = "stirling.flavor",
            stringValue = "proprietary",
            enableIfMissing = true)
    @UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
    @Named("runningProOrHigher")
    public boolean runningProOrHigher() {
        return false;
    }

    @Produces
    @UnlessBuildProperty(
            name = "stirling.flavor",
            stringValue = "proprietary",
            enableIfMissing = true)
    @UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
    @Named("runningEE")
    public boolean runningEnterprise() {
        return false;
    }

    @Produces
    @UnlessBuildProperty(
            name = "stirling.flavor",
            stringValue = "proprietary",
            enableIfMissing = true)
    @UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
    @Named("license")
    public String licenseType() {
        return "NORMAL";
    }

    @Produces
    @Named("scarfEnabled")
    public boolean scarfEnabled() {
        return applicationProperties.getSystem().isScarfEnabled();
    }

    @Produces
    @Named("posthogEnabled")
    public boolean posthogEnabled() {
        return applicationProperties.getSystem().isPosthogEnabled();
    }

    @Produces
    @Named("machineType")
    public String determineMachineType() {
        try {
            boolean isDocker = runningInDocker();
            boolean isKubernetes = System.getenv("KUBERNETES_SERVICE_HOST") != null;
            boolean isBrowserOpen =
                    "true"
                            .equalsIgnoreCase(
                                    config.getOptionalValue("BROWSER_OPEN", String.class)
                                            .orElse(null));

            if (isKubernetes) {
                return "Kubernetes";
            } else if (isDocker) {
                return "Docker";
            } else if (isBrowserOpen) {
                String os = System.getProperty("os.name").toLowerCase(Locale.ROOT);
                if (os.contains("win")) {
                    return "Client-windows";
                } else if (os.contains("mac")) {
                    return "Client-mac";
                } else {
                    return "Client-unix";
                }
            } else {
                return "Server-jar";
            }
        } catch (Exception e) {
            return "Unknown";
        }
    }
}
