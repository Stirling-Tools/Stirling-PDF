package stirling.software.common.cluster;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import org.junit.jupiter.api.Test;

import io.quarkus.arc.DefaultBean;

import jakarta.enterprise.inject.Produces;

import stirling.software.common.cluster.inprocess.InProcessClusterConfiguration;
import stirling.software.common.model.ApplicationProperties;

/**
 * The Spring conditions became CDI {@code @DefaultBean} producers: in-process beans wire unless a
 * distributed backplane supplies its own. Without a CDI container, check both halves directly.
 */
class InProcessConfigurationConditionalTest {

    private static final List<Class<?>> CLUSTER_TYPES =
            List.of(
                    ClusterBackplane.class,
                    JobStore.class,
                    RateLimitStore.class,
                    DistributedLock.class,
                    KeyValueCache.class,
                    InstanceRegistry.class);

    @Test
    void inProcessBeansWireWhenClusterDisabled() {
        InProcessClusterConfiguration config = new InProcessClusterConfiguration();
        assertThat(config.clusterBackplane(new ApplicationProperties())).isNotNull();
        assertThat(config.jobStore()).isNotNull();
        assertThat(config.rateLimitStore()).isNotNull();
        assertThat(config.distributedLock()).isNotNull();
        assertThat(config.keyValueCache()).isNotNull();
        assertThat(config.instanceRegistry()).isNotNull();
    }

    @Test
    void inProcessBeansWireWhenEnabledWithInProcessBackplane() {
        // One producer per cluster interface, so each resolves to a single bean
        List<Method> producers = producers();
        for (Class<?> type : CLUSTER_TYPES) {
            assertThat(producers.stream().filter(m -> m.getReturnType() == type)).hasSize(1);
        }
    }

    @Test
    void inProcessBeansSkippedWhenEnabledWithDistributedBackplane() {
        // @DefaultBean steps aside when a distributed backplane produces the same type
        for (Method producer : producers()) {
            assertThat(producer.isAnnotationPresent(DefaultBean.class))
                    .as(producer.getName())
                    .isTrue();
        }
    }

    private static List<Method> producers() {
        return Arrays.stream(InProcessClusterConfiguration.class.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(Produces.class))
                .toList();
    }
}
