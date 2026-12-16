package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

class MetricsConfigTest {

    private SimpleMeterRegistry registryWithFilter() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        registry.config().meterFilter(new MetricsConfig().meterFilter());
        return registry;
    }

    @Test
    @DisplayName("keeps app, cluster and JVM families visible on the scrape")
    void allowsApplicationAndInfrastructureMeters() {
        SimpleMeterRegistry registry = registryWithFilter();

        Counter.builder("http.requests").register(registry);
        Counter.builder("stirling.mcp.tool.calls").register(registry);
        Counter.builder("stirling_cluster_sticky_miss_total").register(registry);
        Timer.builder("stirling_cluster_backplane_latency_seconds").register(registry);
        Timer.builder("stirling.cluster.heartbeat.seconds").register(registry);
        Gauge.builder("jvm.memory.used", () -> 1.0).register(registry);

        assertNotNull(registry.find("http.requests").meter());
        assertNotNull(registry.find("stirling.mcp.tool.calls").meter());
        assertNotNull(registry.find("stirling_cluster_sticky_miss_total").meter());
        assertNotNull(registry.find("stirling_cluster_backplane_latency_seconds").meter());
        assertNotNull(registry.find("stirling.cluster.heartbeat.seconds").meter());
        assertNotNull(registry.find("jvm.memory.used").meter());
    }

    @Test
    @DisplayName("still rejects meters outside the allowlist")
    void deniesUnknownMeters() {
        SimpleMeterRegistry registry = registryWithFilter();

        Counter.builder("unknown.high.cardinality.meter").register(registry);

        assertNull(registry.find("unknown.high.cardinality.meter").meter());
    }
}
