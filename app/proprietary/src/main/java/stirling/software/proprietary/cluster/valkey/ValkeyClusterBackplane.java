package stirling.software.proprietary.cluster.valkey;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.model.ApplicationProperties;

/** Built by {@link ValkeyBackplaneConfiguration} when {@code cluster.backplane=valkey}. */
@Slf4j
@RequiredArgsConstructor
public class ValkeyClusterBackplane implements ClusterBackplane {

    private final ApplicationProperties applicationProperties;
    private final ValkeyTemplate template;

    @Override
    public boolean isHealthy() {
        try {
            // Single-key EXISTS, not PING: a cluster-wide PING fails if any node is down. The key
            // need not exist; a completed round trip is the signal.
            String key = "stirling:health:" + localNodeId();
            return template.execute(c -> c.exists(key)) != null;
        } catch (RuntimeException ex) {
            log.warn("Valkey backplane health check failed: {}", ex.getMessage());
            return false;
        }
    }

    @Override
    public String backplaneType() {
        return "valkey";
    }

    @Override
    public String localNodeId() {
        return applicationProperties.getCluster().resolvedNodeId();
    }

    /**
     * Valkey TTLs the shared job row on the same expiry, so deleting it again is a wasted round
     * trip. The local sweep still runs.
     */
    @Override
    public boolean shouldRunLocalCleanup() {
        return false;
    }
}
