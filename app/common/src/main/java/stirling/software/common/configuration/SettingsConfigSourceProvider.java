package stirling.software.common.configuration;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.StringJoiner;

import org.eclipse.microprofile.config.spi.ConfigSource;
import org.snakeyaml.engine.v2.api.Load;
import org.snakeyaml.engine.v2.api.LoadSettings;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigSourceFactory;

import lombok.extern.slf4j.Slf4j;

/**
 * Exposes {@code configs/settings.yml} and {@code configs/custom_settings.yml} as MicroProfile
 * config sources, flattened the way Spring flattened YAML ({@code a.b[0].c}).
 *
 * <p>Ordinals sit above {@code application.properties} (250) and below environment variables (300)
 * and system properties (400), so {@code SECURITY_ENABLELOGIN=true} still overrides the file.
 * {@code custom_settings.yml} overrides {@code settings.yml}.
 */
@Slf4j
public class SettingsConfigSourceProvider implements ConfigSourceFactory {

    static final int SETTINGS_ORDINAL = 275;

    @Override
    public Iterable<ConfigSource> getConfigSources(ConfigSourceContext context) {
        int base = SETTINGS_ORDINAL;
        List<ConfigSource> sources = new ArrayList<>(2);
        sources.add(load(Path.of(InstallationPathConfig.getSettingsPath()), base));
        sources.add(load(Path.of(InstallationPathConfig.getCustomSettingsPath()), base + 1));
        return sources;
    }

    @Override
    public java.util.OptionalInt getPriority() {
        // Factories cannot see each other; LayeredFactoryConfig reads these directly
        return java.util.OptionalInt.of(300);
    }

    static ConfigSource load(Path file, int ordinal) {
        Map<String, String> properties = new LinkedHashMap<>();
        if (Files.isRegularFile(file)) {
            try (InputStream in = Files.newInputStream(file)) {
                Object root = new Load(LoadSettings.builder().build()).loadFromInputStream(in);
                flatten("", root, properties);
            } catch (IOException | RuntimeException e) {
                log.error("Could not read settings file {}", file, e);
            }
        }
        return new MapConfigSource("settings:" + file, ordinal, properties);
    }

    static void flatten(String prefix, Object node, Map<String, String> out) {
        if (node instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String key = String.valueOf(entry.getKey());
                flatten(prefix.isEmpty() ? key : prefix + "." + key, entry.getValue(), out);
            }
        } else if (node instanceof Collection<?> list) {
            int i = 0;
            boolean scalars = true;
            StringJoiner joined = new StringJoiner(",");
            for (Object item : list) {
                flatten(prefix + "[" + i++ + "]", item, out);
                if (item instanceof Map || item instanceof Collection) {
                    scalars = false;
                } else {
                    joined.add(item == null ? "" : escapeComma(String.valueOf(item)));
                }
            }
            // Lets getValues("a.b") read a scalar list without knowing it was indexed
            if (scalars && !prefix.isEmpty()) {
                out.put(prefix, joined.toString());
            }
        } else if (!prefix.isEmpty()) {
            out.put(prefix, node == null ? "" : String.valueOf(node));
        }
    }

    private static String escapeComma(String value) {
        return value.replace("\\", "\\\\").replace(",", "\\,");
    }

    /** Immutable flattened view of one settings file. */
    static final class MapConfigSource implements ConfigSource {
        private final String name;
        private final int ordinal;
        private final Map<String, String> properties;

        MapConfigSource(String name, int ordinal, Map<String, String> properties) {
            this.name = name;
            this.ordinal = ordinal;
            this.properties = Map.copyOf(properties);
        }

        @Override
        public Set<String> getPropertyNames() {
            return properties.keySet();
        }

        @Override
        public Map<String, String> getProperties() {
            return properties;
        }

        @Override
        public String getValue(String propertyName) {
            return properties.get(propertyName);
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public int getOrdinal() {
            return ordinal;
        }
    }
}
