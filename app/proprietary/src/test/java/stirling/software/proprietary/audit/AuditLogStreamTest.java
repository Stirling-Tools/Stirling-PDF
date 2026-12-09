package stirling.software.proprietary.audit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mock.env.MockEnvironment;

import stirling.software.common.config.LogNodeNamePostProcessor;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.config.AuditConfigurationProperties;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

class AuditLogStreamTest {

    private static final Instant AT = Instant.parse("2026-12-07T10:15:30.123Z");

    private final JsonMapper mapper = JsonMapper.builder().build();
    private final ListAppender<ILoggingEvent> fileLines = new ListAppender<>();
    private final ListAppender<ILoggingEvent> consoleLines = new ListAppender<>();

    @BeforeEach
    void attach() {
        fileLines.start();
        consoleLines.start();
        logger("stirling.audit.file").addAppender(fileLines);
        logger("stirling.audit.console").addAppender(consoleLines);
    }

    @AfterEach
    void detach() {
        logger("stirling.audit.file").detachAppender(fileLines);
        logger("stirling.audit.console").detachAppender(consoleLines);
    }

    @Test
    void writesOneJsonLinePerEnabledTarget() {
        AuditLogStream stream = stream(true, true, true);

        stream.write(AT, "alice", "PDF_PROCESS", "WEB", Map.of("path", "/api/v1/misc/compress"));

        assertEquals(1, fileLines.list.size());
        assertEquals(1, consoleLines.list.size());
        JsonNode line = mapper.readTree(fileLines.list.get(0).getFormattedMessage());
        assertEquals("alice", line.get("user").asString());
        assertEquals("node-a", line.get("node").asString());
        assertEquals(
                fileLines.list.get(0).getFormattedMessage(),
                consoleLines.list.get(0).getFormattedMessage());
    }

    @Test
    void writesNothingWhenTargetsAreOff() {
        AuditLogStream stream = stream(false, false, true);

        stream.write(AT, "alice", "PDF_PROCESS", null, Map.of("k", "v"));

        assertFalse(stream.isEnabled());
        assertTrue(fileLines.list.isEmpty());
        assertTrue(consoleLines.list.isEmpty());
    }

    @Test
    void writesNothingWithoutEnterpriseLicence() {
        AuditLogStream stream = stream(true, true, false);

        stream.write(AT, "alice", "PDF_PROCESS", null, Map.of("k", "v"));

        assertFalse(stream.isEnabled());
        assertTrue(fileLines.list.isEmpty());
        assertTrue(consoleLines.list.isEmpty());
    }

    @Test
    void writesNothingWhenAuditIsOff() {
        ApplicationProperties properties = new ApplicationProperties();
        var audit = properties.getPremium().getEnterpriseFeatures().getAudit();
        audit.setEnabled(false);
        audit.setWriteToLogFile(true);
        audit.setWriteToConsole(true);
        AuditLogStream stream =
                new AuditLogStream(
                        new AuditConfigurationProperties(properties),
                        mapper,
                        new MockEnvironment(),
                        true);

        stream.write(AT, "alice", "USER_FAILED_LOGIN", null, Map.of("k", "v"));

        assertFalse(stream.isEnabled());
        assertTrue(fileLines.list.isEmpty());
        assertTrue(consoleLines.list.isEmpty());
    }

    @Test
    void staysOnOneLineWhenTheSharedMapperIndents() {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getPremium().getEnterpriseFeatures().getAudit().setWriteToLogFile(true);
        JsonMapper indenting =
                JsonMapper.builder().enable(SerializationFeature.INDENT_OUTPUT).build();
        AuditLogStream stream =
                new AuditLogStream(
                        new AuditConfigurationProperties(properties),
                        indenting,
                        new MockEnvironment(),
                        true);

        stream.write(AT, "alice", "PDF_PROCESS", null, Map.of("files", List.of("a.pdf")));

        assertFalse(fileLines.list.get(0).getFormattedMessage().contains("\n"));
    }

    @Test
    void onlyTheFileTargetWritesWhenConsoleIsOff() {
        AuditLogStream stream = stream(true, false, true);

        stream.write(AT, "alice", "PDF_PROCESS", null, Map.of("k", "v"));

        assertEquals(1, fileLines.list.size());
        assertTrue(consoleLines.list.isEmpty());
    }

    @Test
    void promotesKnownFieldsAndKeepsTheRestUnderDetails() {
        Map<String, Object> data = new HashMap<>();
        data.put("__ipAddress", "10.0.0.5");
        data.put("__origin", "API");
        data.put("requestId", "req-1");
        data.put("__apiKeyLabel", "ci-bot");
        data.put("httpMethod", "POST");
        data.put("path", "/api/v1/general/merge-pdfs");
        data.put("statusCode", 200);
        data.put("latencyMs", 42L);
        data.put("principal", "alice");
        data.put("timestamp", "2026-12-07T10:15:30Z");
        data.put("files", List.of(Map.of("name", "a.pdf")));

        Map<String, Object> record =
                AuditLogStream.toRecord(AT, "node-a", "alice", "PDF_PROCESS", "WEB", data);

        assertEquals("2026-12-07T10:15:30.123Z", record.get("@timestamp"));
        assertEquals("audit", record.get("log_type"));
        assertEquals(1, record.get("schema_version"));
        assertEquals("PDF_PROCESS", record.get("event_type"));
        assertEquals("success", record.get("action"));
        assertEquals("Stirling-PDF", record.get("app"));
        assertEquals("node-a", record.get("node"));
        assertFalse(record.containsKey("host"));
        assertEquals("alice", record.get("user"));
        assertEquals("10.0.0.5", record.get("src"));
        assertEquals("API", record.get("origin"));
        assertFalse(record.containsKey("source"));
        assertEquals("req-1", record.get("request_id"));
        assertEquals("ci-bot", record.get("api_key_label"));
        assertEquals("POST", record.get("http_method"));
        assertEquals("/api/v1/general/merge-pdfs", record.get("uri_path"));
        assertEquals(200, record.get("http_status"));
        assertEquals(42L, record.get("duration_ms"));
        assertEquals(
                Map.of("source", "WEB", "files", List.of(Map.of("name", "a.pdf"))),
                record.get("details"));
    }

    @Test
    void fallsBackToClientIpAndOmitsMissingFields() {
        Map<String, Object> record =
                AuditLogStream.toRecord(
                        AT, null, null, "HTTP_REQUEST", null, Map.of("clientIp", "192.0.2.1"));

        assertEquals("192.0.2.1", record.get("src"));
        assertFalse(record.containsKey("node"));
        assertFalse(record.containsKey("user"));
        assertFalse(record.containsKey("details"));
    }

    @Test
    void eventIdsAreUnique() {
        Object first = AuditLogStream.toRecord(AT, null, "a", "X", null, Map.of()).get("event_id");
        Object second = AuditLogStream.toRecord(AT, null, "a", "X", null, Map.of()).get("event_id");

        assertFalse(first.equals(second));
    }

    @Test
    void failedLoginIsAlwaysFailure() {
        assertEquals(
                "failure",
                AuditLogStream.outcome("USER_FAILED_LOGIN", Map.of("outcome", "success")));
    }

    @Test
    void statedOutcomeWinsOverHttpStatus() {
        assertEquals(
                "failure",
                AuditLogStream.outcome(
                        "PDF_PROCESS", Map.of("outcome", "failure", "statusCode", 200)));
        assertEquals("success", AuditLogStream.outcome("PDF_PROCESS", Map.of("status", "SUCCESS")));
        assertEquals("success", AuditLogStream.outcome("MCP_TOOL_CALL", Map.of("outcome", "ok")));
        assertEquals(
                "failure", AuditLogStream.outcome("MCP_TOOL_CALL", Map.of("outcome", "error")));
        assertEquals(
                "unknown", AuditLogStream.outcome("MCP_TOOL_CALL", Map.of("outcome", "pending")));
    }

    @Test
    void httpStatusDecidesWhenNothingIsStated() {
        assertEquals("failure", AuditLogStream.outcome("HTTP_REQUEST", Map.of("statusCode", 403)));
        assertEquals(
                "success", AuditLogStream.outcome("HTTP_REQUEST", Map.of("statusCode", "204")));
        assertEquals("unknown", AuditLogStream.outcome("UI_DATA", Map.of()));
    }

    @Test
    void unrecognisedStatusTextStaysInDetails() {
        Map<String, Object> record =
                AuditLogStream.toRecord(AT, null, "a", "X", null, Map.of("status", "queued"));

        assertEquals("unknown", record.get("action"));
        assertEquals(Map.of("status", "queued"), record.get("details"));
        assertNull(record.get("http_status"));
    }

    private AuditLogStream stream(boolean toFile, boolean toConsole, boolean runningEE) {
        ApplicationProperties properties = new ApplicationProperties();
        var audit = properties.getPremium().getEnterpriseFeatures().getAudit();
        audit.setWriteToLogFile(toFile);
        audit.setWriteToConsole(toConsole);
        MockEnvironment environment =
                new MockEnvironment()
                        .withProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY, "node-a");
        return new AuditLogStream(
                new AuditConfigurationProperties(properties), mapper, environment, runningEE);
    }

    private static Logger logger(String name) {
        return (Logger) LoggerFactory.getLogger(name);
    }
}
