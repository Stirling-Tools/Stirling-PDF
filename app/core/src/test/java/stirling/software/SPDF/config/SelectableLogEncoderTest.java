package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.Test;
import org.springframework.core.env.Environment;
import org.springframework.mock.env.MockEnvironment;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.LoggingEvent;
import ch.qos.logback.classic.util.LogbackMDCAdapter;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class SelectableLogEncoderTest {

    private static final String PATTERN = "%p %m%n";

    @Test
    void writesTextWithoutSpringEnvironment() {
        SelectableLogEncoder encoder = started(newContext());

        assertFalse(encoder.writesJson());
        assertEquals("INFO hello" + System.lineSeparator(), encode(encoder));
    }

    @Test
    void writesTextByDefault() {
        SelectableLogEncoder encoder = started(contextWith(new MockEnvironment()));

        assertFalse(encoder.writesJson());
        assertEquals("INFO hello" + System.lineSeparator(), encode(encoder));
    }

    @Test
    void writesEcsJsonWhenRequested() {
        MockEnvironment environment =
                new MockEnvironment()
                        .withProperty(SelectableLogEncoder.FORMAT_PROPERTY, " JSON ")
                        .withProperty("logging.structured.json.add.log_type", "app");
        SelectableLogEncoder encoder = started(contextWith(environment));

        assertTrue(encoder.writesJson());
        String line = encode(encoder);
        assertTrue(line.endsWith("\n"));
        assertEquals(1, line.strip().lines().count());
        JsonNode json = JsonMapper.builder().build().readTree(line);
        assertEquals("hello", json.get("message").asString());
        assertEquals("INFO", json.get("log").get("level").asString());
        assertEquals("app", json.get("log_type").asString());
    }

    @Test
    void unknownFormatFallsBackToText() {
        MockEnvironment environment =
                new MockEnvironment().withProperty(SelectableLogEncoder.FORMAT_PROPERTY, "xml");
        SelectableLogEncoder encoder = started(contextWith(environment));

        assertFalse(encoder.writesJson());
    }

    private static LoggerContext contextWith(Environment environment) {
        LoggerContext context = newContext();
        context.putObject(Environment.class.getName(), environment);
        return context;
    }

    private static LoggerContext newContext() {
        LoggerContext context = new LoggerContext();
        context.setMDCAdapter(new LogbackMDCAdapter());
        return context;
    }

    private static SelectableLogEncoder started(LoggerContext context) {
        SelectableLogEncoder encoder = new SelectableLogEncoder();
        encoder.setContext(context);
        encoder.setPattern(PATTERN);
        encoder.start();
        return encoder;
    }

    private static String encode(SelectableLogEncoder encoder) {
        LoggerContext context = (LoggerContext) encoder.getContext();
        Logger logger = context.getLogger("test");
        LoggingEvent event =
                new LoggingEvent(Logger.class.getName(), logger, Level.INFO, "hello", null, null);
        return new String(encoder.encode(event), StandardCharsets.UTF_8);
    }
}
