package stirling.software.proprietary.cluster;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;

import stirling.software.common.cluster.StickyMissRecorder;

/** Cluster-only metrics. Valkey latency comes from the client, see ValkeyConnectionConfiguration */
@Component
@ConditionalOnProperty(name = "cluster.enabled", havingValue = "true")
public class ClusterMetrics implements StickyMissRecorder {

    private final Counter stickyMissTotal;

    public ClusterMetrics(MeterRegistry registry) {
        this.stickyMissTotal =
                Counter.builder("stirling_cluster_sticky_miss_total")
                        .description(
                                "Requests for a job whose result lives on another node. A high"
                                        + " value means load balancer stickiness is broken.")
                        .register(registry);
    }

    @Override
    public void recordStickyMiss() {
        stickyMissTotal.increment();
    }
}
