package stirling.software.SPDF.config;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.eclipse.microprofile.config.spi.ConfigSource;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigSourceFactory;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.controller.web.UploadLimitService;
import stirling.software.common.configuration.LayeredFactoryConfig;

/**
 * Sets the HTTP body limit from SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE, else fileUploadLimit
 * (settings.yml, SYSTEMFILEUPLOADLIMIT or SYSTEM_MAXFILESIZE), else 2000MB.
 */
@Slf4j
public class MultipartConfiguration implements ConfigSourceFactory {

    static final String BODY_LIMIT_KEY = "quarkus.http.limits.max-body-size";
    // Above application.properties, below env vars so QUARKUS_HTTP_LIMITS_MAX_BODY_SIZE wins
    static final int ORDINAL = 251;
    static final long DEFAULT_LIMIT = 2000L * 1024 * 1024;
    private static final Pattern DATA_SIZE = Pattern.compile("^(\\d+)([A-Za-z]{0,2})$");

    @Override
    public Iterable<ConfigSource> getConfigSources(ConfigSourceContext context) {
        long bytes = resolveLimit(System.getenv(), settingsValue(context));
        Map<String, String> values = Map.of(BODY_LIMIT_KEY, Long.toString(bytes));
        return List.of(new FixedSource(values));
    }

    private static String settingsValue(ConfigSourceContext context) {
        return new LayeredFactoryConfig(context).get("system.fileUploadLimit");
    }

    static long resolveLimit(Map<String, String> env, String settingsLimit) {
        String springMax = env.get("SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE");
        if (springMax != null && !springMax.isBlank()) {
            long parsed = parseDataSize(springMax.trim());
            if (parsed > 0) {
                log.info("Using SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE: {}", springMax);
                return parsed;
            }
            log.warn("Failed to parse SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE: {}", springMax);
        }
        long limit = UploadLimitService.parseLimit(fileUploadLimit(env, settingsLimit));
        if (limit > 0) {
            log.info("Using fileUploadLimit setting: {} bytes", limit);
            return limit;
        }
        log.info("Using default multipart file upload limit: 2000MB");
        return DEFAULT_LIMIT;
    }

    // Mirrors ApplicationProperties.initializeFileUploadLimitFromEnv
    private static String fileUploadLimit(Map<String, String> env, String settingsLimit) {
        if (settingsLimit != null && !settingsLimit.isEmpty()) {
            return settingsLimit;
        }
        String limit = env.get("SYSTEMFILEUPLOADLIMIT");
        if (limit != null && !limit.isBlank()) {
            return limit.trim();
        }
        String maxMb = env.get("SYSTEM_MAXFILESIZE");
        if (maxMb == null || maxMb.isBlank()) {
            return null;
        }
        try {
            long mb = Long.parseLong(maxMb.trim());
            return mb > 0 && mb <= 999 ? mb + "MB" : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** Spring's DataSize format: digits plus optional B/KB/MB/GB/TB, bytes by default. */
    static long parseDataSize(String text) {
        Matcher m = DATA_SIZE.matcher(text);
        if (!m.matches()) {
            return -1;
        }
        long amount;
        try {
            amount = Long.parseLong(m.group(1));
        } catch (NumberFormatException e) {
            return -1;
        }
        long unit =
                switch (m.group(2).toUpperCase(Locale.ROOT)) {
                    case "", "B" -> 1L;
                    case "KB" -> 1024L;
                    case "MB" -> 1024L * 1024;
                    case "GB" -> 1024L * 1024 * 1024;
                    case "TB" -> 1024L * 1024 * 1024 * 1024;
                    default -> -1L;
                };
        if (unit < 0) {
            return -1;
        }
        try {
            return Math.multiplyExact(amount, unit);
        } catch (ArithmeticException e) {
            return -1;
        }
    }

    private record FixedSource(Map<String, String> values) implements ConfigSource {
        @Override
        public Set<String> getPropertyNames() {
            return values.keySet();
        }

        @Override
        public String getValue(String propertyName) {
            return values.get(propertyName);
        }

        @Override
        public String getName() {
            return "stirling-upload-limit";
        }

        @Override
        public int getOrdinal() {
            return ORDINAL;
        }
    }
}
