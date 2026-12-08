package stirling.software.proprietary.testsupport;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import java.util.Map;

import org.eclipse.microprofile.config.spi.ConfigSource;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigSourceFactory;
import io.smallrye.config.ConfigValue;

/** A {@link ConfigSourceContext} backed by a map, for driving config source factories directly. */
public final class ConfigSourceContexts {

    private ConfigSourceContexts() {}

    public static ConfigSourceContext of(Map<String, String> values) {
        ConfigSourceContext context = mock(ConfigSourceContext.class);
        lenient()
                .when(context.getValue(anyString()))
                .thenAnswer(
                        inv -> {
                            String key = inv.getArgument(0);
                            String value = values.get(key);
                            return value == null
                                    ? null
                                    : ConfigValue.builder()
                                            .withName(key)
                                            .withValue(value)
                                            .withConfigSourceOrdinal(1000)
                                            .build();
                        });
        lenient().when(context.iterateNames()).thenAnswer(inv -> values.keySet().iterator());
        return context;
    }

    /** The first source the factory produces for {@code values}. */
    public static ConfigSource first(ConfigSourceFactory factory, Map<String, String> values) {
        return factory.getConfigSources(of(values)).iterator().next();
    }
}
