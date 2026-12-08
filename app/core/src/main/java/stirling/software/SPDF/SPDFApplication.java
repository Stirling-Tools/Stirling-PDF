package stirling.software.SPDF;

import java.io.IOException;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Pattern;

import org.eclipse.microprofile.config.ConfigProvider;

import io.github.pixee.security.SystemCommand;
import io.quarkus.arc.Arc;
import io.quarkus.runtime.Quarkus;
import io.quarkus.runtime.StartupEvent;
import io.quarkus.runtime.annotations.QuarkusMain;
import io.quarkus.value.registry.ValueRegistry;
import io.quarkus.vertx.http.HttpServer;
import io.quarkus.vertx.http.HttpServerStart;

import jakarta.annotation.Priority;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.event.ObservesAsync;
import jakarta.inject.Singleton;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.AppConfig;
import stirling.software.common.configuration.ConfigInitializer;
import stirling.software.common.configuration.Environment;
import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.util.JpdfiumNativePreloader;

@Slf4j
@QuarkusMain
@Singleton
public class SPDFApplication {

    private static final Pattern PORT_SUFFIX_PATTERN = Pattern.compile(".+:\\d+$");
    private static final Pattern URL_SCHEME_PATTERN =
            Pattern.compile("^[a-zA-Z][a-zA-Z0-9+.-]*://.*");
    private static final Pattern TRAILING_SLASH_PATTERN = Pattern.compile("/+$");
    private static String serverPortStatic;
    private static String baseUrlStatic;
    private static String contextPathStatic;

    private final AppConfig appConfig;
    private final Environment env;

    public SPDFApplication(AppConfig appConfig, Environment env) {
        this.appConfig = appConfig;
        this.env = env;
    }

    public static void main(String[] args) {
        JpdfiumNativePreloader.preloadBundledNatives();
        // settings.yml must exist before Quarkus reads it as a config source
        try {
            new ConfigInitializer().ensureConfigExists();
        } catch (IOException | URISyntaxException e) {
            log.error("Error initialising configuration", e);
        }
        log.info("Settings file: {}", InstallationPathConfig.getSettingsPath());
        log.info("Custom settings file: {}", InstallationPathConfig.getCustomSettingsPath());
        applyCommandLineProperties(args);
        enableFileLogging(InstallationPathConfig.getLogPath());
        Quarkus.run(args);
    }

    /** The rolling info.log and invalid-auths.log logback.xml wrote, unless already configured. */
    static void enableFileLogging(String logDir) {
        setIfAbsent("quarkus.log.file.enabled", "true");
        setIfAbsent("quarkus.log.file.path", Path.of(logDir, "info.log").toString());
        setIfAbsent("quarkus.log.handler.file.AUTHLOG.enabled", "true");
        setIfAbsent(
                "quarkus.log.handler.file.AUTHLOG.path",
                Path.of(logDir, "invalid-auths.log").toString());
    }

    private static void setIfAbsent(String key, String value) {
        if (System.getProperty(key) == null) {
            System.setProperty(key, value);
        }
    }

    /** Spring's {@code --key=value} arguments become system properties, unless already set. */
    static void applyCommandLineProperties(String[] args) {
        if (args == null) {
            return;
        }
        for (String arg : args) {
            int eq = arg.indexOf('=');
            if (arg.startsWith("--") && eq > 2) {
                String key = arg.substring(2, eq);
                if (System.getProperty(key) == null) {
                    System.setProperty(key, arg.substring(eq + 1));
                }
            }
        }
    }

    void onStart(@Observes @Priority(Integer.MAX_VALUE) StartupEvent event) {
        init();
        try {
            Files.createDirectories(Path.of(InstallationPathConfig.getTemplatesPath()));
            Files.createDirectories(Path.of(InstallationPathConfig.getStaticPath()));
        } catch (IOException e) {
            log.error("Error creating directories: {}", e.getMessage());
        }
    }

    // StartupEvent fires before Vert.x binds, so server.port=0 (desktop) is only known here
    void onHttpStart(@ObservesAsync HttpServerStart event) {
        String port = boundPort();
        if (port != null) {
            serverPortStatic = port;
            baseUrlStatic = normalizeBackendUrl(appConfig.getBackendUrl(), port);
        }
        // Log the actual runtime port for Tauri to parse
        log.info("Stirling-PDF running on port: {}", serverPortStatic);
        printStartupLogs();
    }

    private static String boundPort() {
        var container = Arc.container();
        var registry = container == null ? null : container.instance(ValueRegistry.class);
        if (registry != null && registry.isAvailable()) {
            Integer port = registry.get().getOrDefault(HttpServer.HTTP_PORT, 0);
            if (port != null && port > 0) {
                return String.valueOf(port);
            }
        }
        return actualPort();
    }

    private static String actualPort() {
        String port = System.getProperty("quarkus.http.port");
        if (port != null) {
            return port;
        }
        return ConfigProvider.getConfig()
                .getOptionalValue("quarkus.http.port", String.class)
                .orElse(null);
    }

    void init() {
        String backendUrl = appConfig.getBackendUrl();
        String contextPath = appConfig.getContextPath();
        String serverPort = appConfig.getServerPort();
        baseUrlStatic = normalizeBackendUrl(backendUrl, serverPort);
        contextPathStatic = contextPath;
        serverPortStatic = serverPort;
        String url = buildFullUrl(baseUrlStatic, serverPortStatic, contextPathStatic);

        // Log Tauri mode information
        if (Boolean.parseBoolean(System.getProperty("STIRLING_PDF_TAURI_MODE", "false"))) {
            String parentPid = System.getenv("TAURI_PARENT_PID");
            log.info(
                    "Running in Tauri mode. Parent process PID: {}",
                    parentPid != null ? parentPid : "not set");
        }
        // Standard browser opening logic
        String browserOpenEnv = env.getProperty("BROWSER_OPEN");
        boolean browserOpen = browserOpenEnv != null && "true".equalsIgnoreCase(browserOpenEnv);
        if (browserOpen) {
            try {
                String os = System.getProperty("os.name").toLowerCase();
                Runtime rt = Runtime.getRuntime();

                if (os.contains("win")) {
                    // For Windows
                    SystemCommand.runCommand(rt, "rundll32 url.dll,FileProtocolHandler " + url);
                } else if (os.contains("mac")) {
                    SystemCommand.runCommand(rt, "open " + url);
                } else if (os.contains("nix") || os.contains("nux")) {
                    SystemCommand.runCommand(rt, "xdg-open " + url);
                }
            } catch (IOException e) {
                log.error("Error opening browser: {}", e.getMessage());
            }
        }
    }

    public static void setServerPortStatic(String port) {
        if ("auto".equalsIgnoreCase(port)) {
            // Port 0 lets Quarkus pick a free port
            SPDFApplication.serverPortStatic = "0";
        } else {
            SPDFApplication.serverPortStatic = port;
        }
    }

    private static void printStartupLogs() {
        String url = buildFullUrl(baseUrlStatic, serverPortStatic, contextPathStatic);
        log.info("Navigate to {}", url);
    }

    public static String getStaticBaseUrl() {
        return baseUrlStatic;
    }

    public static String getStaticPort() {
        return serverPortStatic;
    }

    public static String getStaticContextPath() {
        return contextPathStatic;
    }

    private static String buildFullUrl(String backendUrl, String port, String contextPath) {
        String normalizedBase = normalizeBackendUrl(backendUrl, port);

        String normalizedContextPath =
                (contextPath == null || contextPath.isBlank() || "/".equals(contextPath))
                        ? "/"
                        : (contextPath.startsWith("/") ? contextPath : "/" + contextPath);

        return normalizedBase + normalizedContextPath;
    }

    private static String normalizeBackendUrl(String backendUrl, String port) {
        String trimmedBase =
                (backendUrl == null || backendUrl.isBlank())
                        ? "http://localhost"
                        : TRAILING_SLASH_PATTERN.matcher(backendUrl.trim()).replaceAll("");
        boolean hasScheme = URL_SCHEME_PATTERN.matcher(trimmedBase).matches();
        String baseForParsing = hasScheme ? trimmedBase : "http://" + trimmedBase;
        Integer parsedPort = parsePort(port);

        try {
            java.net.URI uri = new java.net.URI(baseForParsing);
            String scheme = uri.getScheme() == null ? "http" : uri.getScheme();
            String host = uri.getHost();
            if (host == null) {
                return appendPortFallback(trimmedBase, parsedPort);
            }

            boolean defaultHttp =
                    "http".equalsIgnoreCase(scheme) && Integer.valueOf(80).equals(parsedPort);
            boolean defaultHttps =
                    "https".equalsIgnoreCase(scheme) && Integer.valueOf(443).equals(parsedPort);

            int effectivePort = uri.getPort();
            if (effectivePort == -1 && parsedPort != null && !defaultHttp && !defaultHttps) {
                effectivePort = parsedPort;
            }

            java.net.URI rebuilt =
                    new java.net.URI(
                            scheme,
                            uri.getUserInfo(),
                            host,
                            effectivePort,
                            uri.getPath(),
                            uri.getQuery(),
                            uri.getFragment());
            return rebuilt.toString();
        } catch (java.net.URISyntaxException e) {
            return appendPortFallback(trimmedBase, parsedPort);
        }
    }

    private static Integer parsePort(String port) {
        if (port == null || port.isBlank()) {
            return null;
        }
        try {
            int parsed = Integer.parseInt(port);
            return parsed > 0 ? parsed : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static String appendPortFallback(String trimmedBase, Integer port) {
        if (port == null) {
            return trimmedBase;
        }
        if (PORT_SUFFIX_PATTERN.matcher(trimmedBase).matches()) {
            return trimmedBase;
        }
        return trimmedBase + ":" + port;
    }
}
