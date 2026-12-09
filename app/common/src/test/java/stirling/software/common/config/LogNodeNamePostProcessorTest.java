package stirling.software.common.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import stirling.software.common.model.ApplicationProperties;

class LogNodeNamePostProcessorTest {

    private final LogNodeNamePostProcessor processor = new LogNodeNamePostProcessor();

    @Test
    void usesClusterNodeIdWhenSet() {
        MockEnvironment environment =
                new MockEnvironment().withProperty("cluster.node.id", "web-2");

        processor.postProcessEnvironment(environment, null);

        assertEquals("web-2", environment.getProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY));
    }

    @Test
    void explicitNodeNameWins() {
        MockEnvironment environment =
                new MockEnvironment()
                        .withProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY, "chosen")
                        .withProperty("cluster.node.id", "web-2");

        processor.postProcessEnvironment(environment, null);

        assertEquals(
                "chosen", environment.getProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY));
    }

    @Test
    void fallsBackToHostNameForJsonLogs() {
        MockEnvironment environment =
                new MockEnvironment().withProperty("system.logFormat", "json");

        processor.postProcessEnvironment(environment, null);

        assertEquals(
                ApplicationProperties.Cluster.localHostname(),
                environment.getProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY));
    }

    @Test
    void fallsBackToHostNameForAuditStreaming() {
        MockEnvironment environment =
                new MockEnvironment()
                        .withProperty("premium.enterpriseFeatures.audit.writeToConsole", "true");

        processor.postProcessEnvironment(environment, null);

        assertEquals(
                ApplicationProperties.Cluster.localHostname(),
                environment.getProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY));
    }

    @Test
    void skipsHostNameLookupOnDefaults() {
        MockEnvironment environment =
                new MockEnvironment().withProperty("system.logFormat", "text");

        processor.postProcessEnvironment(environment, null);

        assertNull(environment.getProperty(LogNodeNamePostProcessor.NODE_NAME_PROPERTY));
    }
}
