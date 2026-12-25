package stirling.software.proprietary.cluster;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

class ClusterMetricsTest {

    @Test
    void recordStickyMissIncrementsCounter() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        ClusterMetrics metrics = new ClusterMetrics(registry);
        metrics.recordStickyMiss();
        metrics.recordStickyMiss();
        assertEquals(2.0, registry.find("stirling_cluster_sticky_miss_total").counter().count());
    }
}
