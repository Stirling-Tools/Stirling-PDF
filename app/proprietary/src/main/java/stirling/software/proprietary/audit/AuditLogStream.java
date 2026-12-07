package stirling.software.proprietary.audit;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import stirling.software.common.config.LogNodeNamePostProcessor;
import stirling.software.proprietary.config.AuditConfigurationProperties;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectWriter;
import tools.jackson.databind.SerializationFeature;

/**
 * Copies audit events, as one JSON object per line, to {@code logs/audit.log} and stdout for log
 * forwarders and container collectors to ship into a SIEM. Needs an Enterprise licence; each target
 * is off unless enabled under {@code premium.enterpriseFeatures.audit}.
 *
 * <p>Line format, schema version 1. Field names follow Splunk's Common Information Model where one
 * fits ({@code user}, {@code src}, {@code action}, {@code app}, {@code uri_path}); {@code action}
 * is {@code success}, {@code failure} or {@code unknown}. No top-level field may be named {@code
 * host} or {@code source}: Splunk adds its own and merges the two, so searches on either find
 * nothing. The instance is {@code node}, and the audit source sits in {@code details}. Fields with
 * no value are left out, and everything the event carries beyond the named fields goes under {@code
 * details}. Renaming or removing a field is a breaking change for customers' searches and needs a
 * new schema version.
 *
 * <p>Callers pass data that has already been through {@code SecretMasker}.
 */
@Component
public class AuditLogStream {

    static final int SCHEMA_VERSION = 1;
    static final String APP = "Stirling-PDF";

    private static final Logger FILE = LoggerFactory.getLogger("stirling.audit.file");
    private static final Logger CONSOLE = LoggerFactory.getLogger("stirling.audit.console");
    private static final Logger log = LoggerFactory.getLogger(AuditLogStream.class);

    private static final Set<String> PROMOTED_KEYS =
            Set.of(
                    "__ipAddress",
                    "clientIp",
                    "__origin",
                    "requestId",
                    "__apiKeyLabel",
                    "httpMethod",
                    "path",
                    "statusCode",
                    "latencyMs",
                    "principal",
                    "timestamp");

    private final boolean toFile;
    private final boolean toConsole;
    private final ObjectWriter writer;
    private final String node;

    public AuditLogStream(
            AuditConfigurationProperties config,
            ObjectMapper mapper,
            Environment environment,
            @Qualifier("runningEE") boolean runningEE) {
        boolean requested = config.isWriteToLogFile() || config.isWriteToConsole();
        if (requested && !runningEE) {
            log.warn(
                    "Audit log streaming is configured but needs an Enterprise licence; audit"
                            + " events will not be written to audit.log or the console");
        }
        boolean active = runningEE && config.isEnabled();
        this.toFile = active && config.isWriteToLogFile();
        this.toConsole = active && config.isWriteToConsole();
        this.writer = mapper.writer().without(SerializationFeature.INDENT_OUTPUT);
        this.node = environment.getProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY);
    }

    public boolean isEnabled() {
        return toFile || toConsole;
    }

    public void write(
            Instant timestamp,
            String principal,
            String type,
            String source,
            Map<String, Object> maskedData) {
        if (!isEnabled()) {
            return;
        }
        try {
            String line =
                    writer.writeValueAsString(
                            toRecord(timestamp, node, principal, type, source, maskedData));
            if (toFile) {
                FILE.info(line);
            }
            if (toConsole) {
                CONSOLE.info(line);
            }
        } catch (Exception e) {
            log.error("Failed to write audit event to the log stream; type={}", type, e);
        }
    }

    static Map<String, Object> toRecord(
            Instant timestamp,
            String node,
            String principal,
            String type,
            String source,
            Map<String, Object> data) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("@timestamp", (timestamp == null ? Instant.now() : timestamp).toString());
        record.put("log_type", "audit");
        record.put("schema_version", SCHEMA_VERSION);
        record.put("event_id", UUID.randomUUID().toString());
        record.put("event_type", type);
        record.put("action", outcome(type, data));
        record.put("app", APP);
        putIfPresent(record, "node", node);
        putIfPresent(record, "user", principal);
        putIfPresent(record, "src", firstPresent(data, "__ipAddress", "clientIp"));
        putIfPresent(record, "origin", data.get("__origin"));
        putIfPresent(record, "request_id", data.get("requestId"));
        putIfPresent(record, "api_key_label", data.get("__apiKeyLabel"));
        putIfPresent(record, "http_method", data.get("httpMethod"));
        putIfPresent(record, "uri_path", data.get("path"));
        putIfPresent(record, "http_status", data.get("statusCode"));
        putIfPresent(record, "duration_ms", data.get("latencyMs"));

        Map<String, Object> details = new LinkedHashMap<>();
        putIfPresent(details, "source", source);
        data.forEach(
                (key, value) -> {
                    if (!PROMOTED_KEYS.contains(key) && value != null) {
                        details.put(key, value);
                    }
                });
        if (!details.isEmpty()) {
            record.put("details", details);
        }
        return record;
    }

    static String outcome(String type, Map<String, Object> data) {
        if (AuditEventType.USER_FAILED_LOGIN.name().equals(type)) {
            return "failure";
        }
        Object stated = firstPresent(data, "outcome", "status");
        if (stated instanceof String text) {
            switch (text.toLowerCase(Locale.ROOT)) {
                case "success", "ok" -> {
                    return "success";
                }
                case "failure", "error" -> {
                    return "failure";
                }
                default -> {}
            }
        }
        Integer httpStatus = asInteger(data.get("statusCode"));
        if (httpStatus != null) {
            return httpStatus >= 400 ? "failure" : "success";
        }
        return "unknown";
    }

    private static Object firstPresent(Map<String, Object> data, String... keys) {
        for (String key : keys) {
            Object value = data.get(key);
            if (value != null && !(value instanceof String text && text.isBlank())) {
                return value;
            }
        }
        return null;
    }

    private static Integer asInteger(Object value) {
        if (value instanceof Number number) {
            return number.intValue();
        }
        if (value instanceof String text) {
            try {
                return Integer.valueOf(text.trim());
            } catch (NumberFormatException e) {
                return null;
            }
        }
        return null;
    }

    private static void putIfPresent(Map<String, Object> record, String key, Object value) {
        if (value != null && !(value instanceof String text && text.isBlank())) {
            record.put(key, value);
        }
    }
}
