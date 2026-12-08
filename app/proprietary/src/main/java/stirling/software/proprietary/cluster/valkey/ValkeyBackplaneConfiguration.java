package stirling.software.proprietary.cluster.valkey;

import org.eclipse.microprofile.health.Readiness;

import io.quarkus.runtime.StartupEvent;
import io.smallrye.health.api.HealthRegistry;

import jakarta.annotation.PreDestroy;
import jakarta.annotation.Priority;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.inject.Alternative;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Inject;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.DistributedLock;
import stirling.software.common.cluster.InstanceRegistry;
import stirling.software.common.cluster.JobStore;
import stirling.software.common.cluster.KeyValueCache;
import stirling.software.common.cluster.RateLimitStore;
import stirling.software.common.cluster.inprocess.InProcessClusterBackplane;
import stirling.software.common.cluster.inprocess.InProcessDistributedLock;
import stirling.software.common.cluster.inprocess.InProcessInstanceRegistry;
import stirling.software.common.cluster.inprocess.InProcessJobStore;
import stirling.software.common.cluster.inprocess.InProcessKeyValueCache;
import stirling.software.common.cluster.inprocess.InProcessRateLimitStore;
import stirling.software.common.configuration.Environment;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.cluster.valkey.ConditionalOnValkeyBackplane.ValkeyBackplaneCondition;

/**
 * Picks Valkey or in-process for every backplane type at runtime (producers cannot be conditional),
 * overriding the {@code @DefaultBean}s of InProcessClusterConfiguration. Owns the Lettuce client.
 */
@Slf4j
@ApplicationScoped
public class ValkeyBackplaneConfiguration {

    /** After ClusterLicenseGate (@Startup(100)), before default-priority startup observers. */
    private static final int STARTUP_PRIORITY = 200;

    private final ApplicationProperties applicationProperties;
    private final Environment environment;
    private final HealthRegistry readinessRegistry;

    private ValkeyTemplate template;
    private ValkeyRateLimitStore rateLimitStore;
    private boolean closed;

    @Inject
    public ValkeyBackplaneConfiguration(
            ApplicationProperties applicationProperties,
            Environment environment,
            @Readiness HealthRegistry readinessRegistry) {
        this.applicationProperties = applicationProperties;
        this.environment = environment;
        this.readinessRegistry = readinessRegistry;
    }

    boolean valkey() {
        return ValkeyBackplaneCondition.isValkey(environment);
    }

    /** Lazily connects; the startup hook forces it early so an unreachable Valkey fails boot. */
    synchronized ValkeyTemplate template() {
        if (closed) {
            throw new IllegalStateException("Valkey backplane is shut down");
        }
        if (template == null) {
            template = new ValkeyConnectionConfiguration(applicationProperties).connect();
        }
        return template;
    }

    void connectOnStartup(@Observes @Priority(STARTUP_PRIORITY) StartupEvent event) {
        if (!valkey()) {
            return;
        }
        ValkeyTemplate t = template();
        valkeyRateLimitStore();
        readinessRegistry.register(
                ValkeyBackplaneHealthIndicator.NAME,
                new ValkeyBackplaneHealthIndicator(
                        new ValkeyClusterBackplane(applicationProperties, t)));
    }

    @PreDestroy
    synchronized void shutdown() {
        // Context destruction runs after ShutdownEvent observers, so node deregister still works.
        closed = true;
        if (rateLimitStore != null) {
            rateLimitStore.shutdown();
            rateLimitStore = null;
        }
        if (template != null) {
            template.close();
            template = null;
        }
    }

    @Produces
    @Alternative
    @Priority(1)
    @ApplicationScoped
    public ClusterBackplane clusterBackplane() {
        if (!valkey()) {
            log.debug("Cluster backplane: in-process (single node)");
            return new InProcessClusterBackplane(applicationProperties);
        }
        return new ValkeyClusterBackplane(applicationProperties, template());
    }

    @Produces
    @Alternative
    @Priority(1)
    @ApplicationScoped
    public JobStore jobStore() {
        return valkey() ? new ValkeyJobStore(template()) : new InProcessJobStore();
    }

    @Produces
    @Alternative
    @Priority(1)
    @ApplicationScoped
    public DistributedLock distributedLock() {
        return valkey() ? new ValkeyDistributedLock(template()) : new InProcessDistributedLock();
    }

    @Produces
    @Alternative
    @Priority(1)
    @ApplicationScoped
    public KeyValueCache keyValueCache() {
        return valkey() ? new ValkeyKeyValueCache(template()) : new InProcessKeyValueCache();
    }

    @Produces
    @Alternative
    @Priority(1)
    @ApplicationScoped
    public InstanceRegistry instanceRegistry() {
        return valkey() ? new ValkeyInstanceRegistry(template()) : new InProcessInstanceRegistry();
    }

    @Produces
    @Alternative
    @Priority(1)
    @ApplicationScoped
    public RateLimitStore rateLimitStore() {
        return valkey() ? valkeyRateLimitStore() : new InProcessRateLimitStore();
    }

    /** One instance; built at startup, as the old @Startup bean was. */
    private synchronized ValkeyRateLimitStore valkeyRateLimitStore() {
        if (rateLimitStore == null) {
            rateLimitStore = new ValkeyRateLimitStore(template());
        }
        return rateLimitStore;
    }
}
