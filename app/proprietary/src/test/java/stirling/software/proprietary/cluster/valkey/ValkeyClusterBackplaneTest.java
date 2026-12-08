package stirling.software.proprietary.cluster.valkey;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Map;
import java.util.function.Function;

import org.eclipse.microprofile.health.HealthCheck;
import org.eclipse.microprofile.health.HealthCheckResponse;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import io.lettuce.core.RedisConnectionException;
import io.lettuce.core.cluster.api.sync.RedisClusterCommands;
import io.smallrye.health.api.HealthRegistry;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.testsupport.MockEnvironment;
import stirling.software.proprietary.testsupport.ReflectionTestUtils;

// The probe must be a single-key command via the template: PING fans out to every cluster
// master and fails if any one node is down, restarting healthy pods on each liveness tick.
class ValkeyClusterBackplaneTest {

    private static ValkeyClusterBackplane backplane(ValkeyTemplate template) {
        ApplicationProperties props = new ApplicationProperties();
        props.getCluster().getNode().setId("n-1");
        return new ValkeyClusterBackplane(props, template);
    }

    @SuppressWarnings("unchecked")
    private static RedisClusterCommands<String, String> commands() {
        return mock(RedisClusterCommands.class);
    }

    /** A template whose shared connection runs every action against {@code commands}. */
    @SuppressWarnings("unchecked")
    private static ValkeyTemplate templateOver(RedisClusterCommands<String, String> commands) {
        ValkeyTemplate template = mock(ValkeyTemplate.class);
        when(template.execute(any()))
                .thenAnswer(
                        inv ->
                                ((Function<RedisClusterCommands<String, String>, Object>)
                                                inv.getArgument(0))
                                        .apply(commands));
        return template;
    }

    @Test
    @DisplayName("healthy when the single-key probe answers; PING is never issued")
    void isHealthy_usesSingleKeyProbe_andNeverPings() {
        RedisClusterCommands<String, String> commands = commands();
        when(commands.exists(anyString())).thenReturn(0L);

        assertTrue(backplane(templateOver(commands)).isHealthy());

        // The signal is "the command completed", not the count - the key is never written.
        verify(commands, times(1)).exists("stirling:health:n-1");
        // Critical: a PING would fan out across a cluster.
        verify(commands, never()).ping();
    }

    // Lettuce only returns null while queueing inside a pipeline or MULTI, which this template
    // never is, so only the round trip matters.
    @Test
    @DisplayName("healthy whichever count the probe returns - only the round trip matters")
    void isHealthy_ignoresProbeReplyValue() {
        RedisClusterCommands<String, String> exists = commands();
        when(exists.exists(anyString())).thenReturn(1L);
        assertTrue(backplane(templateOver(exists)).isHealthy());

        RedisClusterCommands<String, String> missing = commands();
        when(missing.exists(anyString())).thenReturn(0L);
        assertTrue(backplane(templateOver(missing)).isHealthy());
    }

    @Test
    @DisplayName("unhealthy when the connection to Valkey is down")
    void isHealthy_returnsFalseOnConnectionFailure() {
        RedisClusterCommands<String, String> commands = commands();
        // The exception a real outage surfaces, rather than a synthetic RuntimeException.
        when(commands.exists(anyString()))
                .thenThrow(new RedisConnectionException("connection refused"));

        assertFalse(backplane(templateOver(commands)).isHealthy());
    }

    @Test
    @DisplayName("unhealthy (not propagated) when the probe throws")
    void isHealthy_returnsFalseWhenProbeThrows() {
        RedisClusterCommands<String, String> commands = commands();
        when(commands.exists(anyString())).thenThrow(new RuntimeException("boom"));

        assertFalse(backplane(templateOver(commands)).isHealthy());
    }

    @Test
    void shouldRunLocalCleanup_returnsFalse_valkeyOwnsTtlEviction() {
        assertFalse(backplane(mock(ValkeyTemplate.class)).shouldRunLocalCleanup());
    }

    @Nested
    @DisplayName("health indicator")
    class BackplaneHealthIndicator {

        private static HealthCheckResponse health(RedisClusterCommands<String, String> commands) {
            return new ValkeyBackplaneHealthIndicator(backplane(templateOver(commands))).call();
        }

        private static Map<String, Object> data(HealthCheckResponse response) {
            return response.getData().orElse(Map.of());
        }

        @Test
        @DisplayName("UP with backplane and node details when the probe answers")
        void reportsUp() {
            RedisClusterCommands<String, String> commands = commands();
            when(commands.exists(anyString())).thenReturn(0L);

            HealthCheckResponse health = health(commands);

            assertEquals(HealthCheckResponse.Status.UP, health.getStatus());
            assertEquals("valkey", data(health).get("backplane"));
            assertEquals("n-1", data(health).get("nodeId"));
        }

        @Test
        @DisplayName("DOWN when Valkey is unreachable, so the node drops out of rotation")
        void reportsDownOnOutage() {
            RedisClusterCommands<String, String> commands = commands();
            when(commands.exists(anyString()))
                    .thenThrow(new RedisConnectionException("connection refused"));

            HealthCheckResponse health = health(commands);

            assertEquals(HealthCheckResponse.Status.DOWN, health.getStatus());
            assertEquals("valkey", data(health).get("backplane"));
        }

        @Test
        @DisplayName("DOWN rather than throwing when node-id resolution fails")
        void reportsDownInsteadOfPropagating() {
            ValkeyClusterBackplane broken = mock(ValkeyClusterBackplane.class);
            when(broken.isHealthy()).thenReturn(true);
            when(broken.backplaneType()).thenReturn("valkey");
            when(broken.localNodeId()).thenThrow(new IllegalStateException("no node id"));

            HealthCheckResponse health = new ValkeyBackplaneHealthIndicator(broken).call();

            assertEquals(HealthCheckResponse.Status.DOWN, health.getStatus());
        }

        /** Runs the startup hook that registers the readiness check; returns the registry. */
        private HealthRegistry startWith(MockEnvironment env) {
            HealthRegistry registry = mock(HealthRegistry.class);
            ValkeyBackplaneConfiguration config =
                    new ValkeyBackplaneConfiguration(new ApplicationProperties(), env, registry);
            // Pre-seeded so the hook does not dial a real Valkey.
            ReflectionTestUtils.setField(config, "template", mock(ValkeyTemplate.class));
            ReflectionTestUtils.setField(
                    config, "rateLimitStore", mock(ValkeyRateLimitStore.class));
            config.connectOnStartup(null);
            return registry;
        }

        @Test
        @DisplayName("not registered on a single-node install")
        void absentWhenClusterDisabled() {
            HealthRegistry registry = startWith(new MockEnvironment());
            verify(registry, never()).register(anyString(), any(HealthCheck.class));
        }

        @Test
        @DisplayName("not registered when clustering uses the in-process backplane")
        void absentWhenBackplaneIsInProcess() {
            HealthRegistry registry =
                    startWith(
                            new MockEnvironment()
                                    .withProperty("cluster.enabled", "true")
                                    .withProperty("cluster.backplane", "inprocess"));
            verify(registry, never()).register(anyString(), any(HealthCheck.class));
        }

        @Test
        @DisplayName("registered when the Valkey backplane is active")
        void presentWhenValkeyBackplaneActive() {
            HealthRegistry registry =
                    startWith(
                            new MockEnvironment()
                                    .withProperty("cluster.enabled", "true")
                                    .withProperty("cluster.backplane", "valkey"));
            verify(registry)
                    .register(
                            eq(ValkeyBackplaneHealthIndicator.NAME),
                            any(ValkeyBackplaneHealthIndicator.class));
        }
    }
}
