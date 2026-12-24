package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

class MetricsConfigTest {

    @ParameterizedTest
    @CsvSource({
        "http.requests, true",
        "http.server.requests, true",
        "stirling.mcp.tool.calls, true",
        "stirling.jobs.active, true",
        "stirling_cluster_sticky_miss_total, true",
        "payg.filter.errors, true",
        "lettuce.command.completion, true",
        "hikaricp.connections.pending, true",
        "jvm.memory.used, true",
        "http.client.requests, false",
        "unknown.meter, false"
    })
    void keepsOnlyBoundedFamilies(String name, boolean kept) {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        registry.config().meterFilter(new MetricsConfig().meterFilter());

        registry.counter(name);

        assertEquals(kept, registry.find(name).meter() != null);
    }
}
