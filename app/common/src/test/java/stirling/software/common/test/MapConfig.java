package stirling.software.common.test;

import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import org.eclipse.microprofile.config.Config;
import org.eclipse.microprofile.config.spi.ConfigSource;

import io.smallrye.config.SmallRyeConfig;
import io.smallrye.config.SmallRyeConfigBuilder;

/** Mutable map-backed MicroProfile {@link Config}; stands in for spring-test's MockEnvironment. */
public final class MapConfig {

    private final Map<String, String> values = new ConcurrentHashMap<>();
    private final SmallRyeConfig config;

    public MapConfig() {
        ConfigSource source =
                new ConfigSource() {
                    @Override
                    public Set<String> getPropertyNames() {
                        return values.keySet();
                    }

                    @Override
                    public String getValue(String name) {
                        return values.get(name);
                    }

                    @Override
                    public String getName() {
                        return "test-map";
                    }

                    @Override
                    public int getOrdinal() {
                        return 1000;
                    }
                };
        config = new SmallRyeConfigBuilder().withSources(source).build();
    }

    public MapConfig with(String key, String value) {
        values.put(key, value);
        return this;
    }

    public void set(String key, String value) {
        values.put(key, value);
    }

    public Config config() {
        return config;
    }
}
