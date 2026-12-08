package stirling.software.common.cluster.inprocess;

import io.quarkus.arc.DefaultBean;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.DistributedLock;
import stirling.software.common.cluster.InstanceRegistry;
import stirling.software.common.cluster.JobStore;
import stirling.software.common.cluster.KeyValueCache;
import stirling.software.common.cluster.RateLimitStore;
import stirling.software.common.model.ApplicationProperties;

/**
 * Default cluster backplane wiring: every interface gets an {@code InProcess*} bean. Active when
 * cluster mode is off or {@code cluster.backplane=inprocess}.
 */
@Slf4j
@ApplicationScoped
public class InProcessClusterConfiguration {

    @Produces
    @Singleton
    @DefaultBean
    public ClusterBackplane clusterBackplane(ApplicationProperties applicationProperties) {
        log.debug("Cluster backplane: in-process (single node)");
        return new InProcessClusterBackplane(applicationProperties);
    }

    @Produces
    @Singleton
    @DefaultBean
    public JobStore jobStore() {
        return new InProcessJobStore();
    }

    @Produces
    @Singleton
    @DefaultBean
    public RateLimitStore rateLimitStore() {
        return new InProcessRateLimitStore();
    }

    @Produces
    @Singleton
    @DefaultBean
    public DistributedLock distributedLock() {
        return new InProcessDistributedLock();
    }

    @Produces
    @Singleton
    @DefaultBean
    public KeyValueCache keyValueCache() {
        return new InProcessKeyValueCache();
    }

    @Produces
    @Singleton
    @DefaultBean
    public InstanceRegistry instanceRegistry() {
        return new InProcessInstanceRegistry();
    }
}
