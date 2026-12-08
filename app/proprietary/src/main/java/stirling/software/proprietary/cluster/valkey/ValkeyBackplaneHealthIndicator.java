package stirling.software.proprietary.cluster.valkey;

import org.eclipse.microprofile.health.HealthCheck;
import org.eclipse.microprofile.health.HealthCheckResponse;
import org.eclipse.microprofile.health.HealthCheckResponseBuilder;

import lombok.RequiredArgsConstructor;

import stirling.software.common.cluster.ClusterBackplane;

/**
 * {@code valkeyBackplane} readiness check, so a node with dead Valkey stops getting LB traffic.
 * Registered by {@link ValkeyBackplaneConfiguration} in Valkey mode only.
 */
@RequiredArgsConstructor
public class ValkeyBackplaneHealthIndicator implements HealthCheck {

    static final String NAME = "valkeyBackplane";

    private final ClusterBackplane backplane;

    @Override
    public HealthCheckResponse call() {
        HealthCheckResponseBuilder builder = HealthCheckResponse.named(NAME);
        try {
            return builder.status(backplane.isHealthy())
                    .withData("backplane", backplane.backplaneType())
                    .withData("nodeId", backplane.localNodeId())
                    .build();
        } catch (RuntimeException ex) {
            // isHealthy() swallows its own probe errors; this covers node-id resolution failing.
            return builder.down()
                    .withData("backplane", backplane.backplaneType())
                    .withData("error", ex.getClass().getName() + ": " + ex.getMessage())
                    .build();
        }
    }
}
