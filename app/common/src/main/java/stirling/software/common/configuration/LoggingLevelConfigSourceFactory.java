package stirling.software.common.configuration;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.OptionalInt;

import org.eclipse.microprofile.config.spi.ConfigSource;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigSourceFactory;

/**
 * Spring's {@code logging.level.<category>} (any source, plus {@code LOGGING_LEVEL_*} env vars) as
 * Quarkus log categories. QUARKUS_LOG_* env vars still win.
 */
public class LoggingLevelConfigSourceFactory implements ConfigSourceFactory {

    static final int ORDINAL = 299;
    private static final String PREFIX = "logging.level.";
    private static final String ENV_PREFIX = "LOGGING_LEVEL_";

    @Override
    public Iterable<ConfigSource> getConfigSources(ConfigSourceContext context) {
        Map<String, String> levels = new LinkedHashMap<>();
        LayeredFactoryConfig config = new LayeredFactoryConfig(context);
        for (String name : config.names()) {
            String v = name.startsWith(PREFIX) ? config.get(name) : null;
            if (v != null) {
                put(levels, name.substring(PREFIX.length()), v);
            }
        }
        // Spring relaxed binding: LOGGING_LEVEL_ORG_OPENSAML -> org.opensaml
        System.getenv()
                .forEach(
                        (k, v) -> {
                            if (k.startsWith(ENV_PREFIX) && k.length() > ENV_PREFIX.length()) {
                                String category =
                                        k.substring(ENV_PREFIX.length())
                                                .toLowerCase(Locale.ROOT)
                                                .replace('_', '.');
                                put(levels, category, v);
                            }
                        });
        return List.of(
                new SettingsConfigSourceProvider.MapConfigSource(
                        "spring-logging-levels", ORDINAL, levels));
    }

    static void put(Map<String, String> out, String category, String level) {
        String l = level.trim().toUpperCase(Locale.ROOT);
        if ("root".equalsIgnoreCase(category)) {
            out.put("quarkus.log.level", l);
        } else {
            out.put("quarkus.log.category.\"" + category + "\".level", l);
        }
    }

    @Override
    public OptionalInt getPriority() {
        return OptionalInt.of(50);
    }
}
