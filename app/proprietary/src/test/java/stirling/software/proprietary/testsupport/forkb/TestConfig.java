package stirling.software.proprietary.testsupport.forkb;

import java.util.Map;

import org.eclipse.microprofile.config.Config;
import org.eclipse.microprofile.config.spi.ConfigProviderResolver;

import io.smallrye.config.PropertiesConfigSource;
import io.smallrye.config.SmallRyeConfigBuilder;

/** Installs a map-backed MicroProfile Config for the current classloader until closed. */
public final class TestConfig implements AutoCloseable {

    private final Config config;
    private final ClassLoader loader;

    private TestConfig(Map<String, String> values) {
        loader = Thread.currentThread().getContextClassLoader();
        ConfigProviderResolver resolver = ConfigProviderResolver.instance();
        try {
            resolver.releaseConfig(resolver.getConfig(loader));
        } catch (RuntimeException ignored) {
            // nothing registered yet
        }
        config =
                new SmallRyeConfigBuilder()
                        .withSources(new PropertiesConfigSource(values, "test", 500))
                        .build();
        resolver.registerConfig(config, loader);
    }

    public static TestConfig with(Map<String, String> values) {
        return new TestConfig(values);
    }

    @Override
    public void close() {
        ConfigProviderResolver.instance().releaseConfig(config);
    }
}
