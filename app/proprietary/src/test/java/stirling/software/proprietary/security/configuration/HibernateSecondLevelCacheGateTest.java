package stirling.software.proprietary.security.configuration;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.Map;
import java.util.stream.Collectors;

import org.eclipse.microprofile.config.spi.ConfigSource;
import org.junit.jupiter.api.Test;

import stirling.software.proprietary.data.support.DatabaseConfigSource;
import stirling.software.proprietary.testsupport.ConfigSourceContexts;

/**
 * Pins the second-level cache gate: the process-local regions cannot be invalidated across nodes,
 * so a clustered deployment must stand the cache down, and a multi-instance deployment that does
 * not use cluster mode yet must be able to rule it out explicitly.
 */
class HibernateSecondLevelCacheGateTest {

    private static final String PREFIX = "quarkus.hibernate-orm.\"h2\".unsupported-properties.";

    // The former CacheConfig gate now lives in DatabaseConfigSource as Hibernate properties
    private static Map<String, Object> customize(Map<String, String> settings) {
        ConfigSource source = ConfigSourceContexts.first(new DatabaseConfigSource(), settings);
        return source.getPropertyNames().stream()
                .filter(name -> name.startsWith(PREFIX))
                .collect(
                        Collectors.toMap(
                                name -> name.substring(PREFIX.length()).replace("\"", ""),
                                name -> (Object) parse(source.getValue(name))));
    }

    private static Object parse(String value) {
        return "false".equals(value) || "true".equals(value) ? Boolean.valueOf(value) : value;
    }

    @Test
    void disablesSecondLevelCacheWhenClusterIsEnabled() {
        Map<String, String> properties = new HashMap<>();
        properties.put("cluster.enabled", "true");

        assertThat(customize(properties))
                .containsEntry("hibernate.cache.use_second_level_cache", false)
                .containsEntry("jakarta.persistence.sharedCache.mode", "NONE");
    }

    @Test
    void disablesSecondLevelCacheWhenTurnedOffExplicitly() {
        Map<String, String> properties = new HashMap<>();
        properties.put("secondLevelCache.enabled", "false");

        assertThat(customize(properties))
                .containsEntry("hibernate.cache.use_second_level_cache", false)
                .containsEntry("jakarta.persistence.sharedCache.mode", "NONE");
    }

    @Test
    void clusterModeWinsWhenSecondLevelCacheIsTurnedOnExplicitly() {
        Map<String, String> properties = new HashMap<>();
        properties.put("cluster.enabled", "true");
        properties.put("secondLevelCache.enabled", "true");

        assertThat(customize(properties))
                .containsEntry("hibernate.cache.use_second_level_cache", false);
    }

    @Test
    void leavesSecondLevelCacheAloneForSingleNodeDeployments() {
        assertThat(customize(new HashMap<>())).isEmpty();
    }
}
