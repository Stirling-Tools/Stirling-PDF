package stirling.software.common.configuration;

import java.util.ArrayList;
import java.util.List;

import org.eclipse.microprofile.config.spi.ConfigSource;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigValue;

/**
 * Config lookup for {@code ConfigSourceFactory} code. SmallRye gives every factory the same base
 * context, so settings.yml and profile files are layered in here by ordinal.
 */
public final class LayeredFactoryConfig {

    private final ConfigSourceContext context;
    private final List<ConfigSource> extra = new ArrayList<>();

    public LayeredFactoryConfig(ConfigSourceContext context) {
        this.context = context;
        new ProfilePropertiesConfigSourceFactory().getConfigSources(context).forEach(extra::add);
        new SettingsConfigSourceProvider().getConfigSources(context).forEach(extra::add);
    }

    /**
     * Highest-ordinal value across base sources, profile and settings files, with ${...} expanded.
     */
    public String get(String key) {
        return expand(raw(key), 0);
    }

    private String raw(String key) {
        ConfigValue base = context.getValue(key);
        String value = base == null ? null : base.getValue();
        int ordinal = value == null ? Integer.MIN_VALUE : base.getConfigSourceOrdinal();
        for (ConfigSource source : extra) {
            String v = source.getValue(key);
            if (v != null && source.getOrdinal() > ordinal) {
                value = v;
                ordinal = source.getOrdinal();
            }
        }
        return value;
    }

    // Expands ${name} and ${name:default}, as SmallRye does for the base context
    String expand(String value, int depth) {
        if (value == null || depth > 16 || !value.contains("${")) {
            return value;
        }
        StringBuilder out = new StringBuilder();
        int i = 0;
        while (i < value.length()) {
            int start = value.indexOf("${", i);
            if (start < 0) {
                out.append(value, i, value.length());
                break;
            }
            out.append(value, i, start);
            int end = closingBrace(value, start + 2);
            if (end < 0) {
                out.append(value, start, value.length());
                break;
            }
            String body = value.substring(start + 2, end);
            int colon = defaultSeparator(body);
            String name = colon < 0 ? body : body.substring(0, colon);
            String resolved = get(name);
            if (resolved == null && colon >= 0) {
                resolved = expand(body.substring(colon + 1), depth + 1);
            }
            out.append(resolved == null ? "" : resolved);
            i = end + 1;
        }
        return out.toString();
    }

    private static int closingBrace(String s, int from) {
        int depth = 1;
        for (int i = from; i < s.length(); i++) {
            if (s.startsWith("${", i)) {
                depth++;
                i++;
            } else if (s.charAt(i) == '}' && --depth == 0) {
                return i;
            }
        }
        return -1;
    }

    private static int defaultSeparator(String body) {
        int depth = 0;
        for (int i = 0; i < body.length(); i++) {
            if (body.startsWith("${", i)) {
                depth++;
                i++;
            } else if (body.charAt(i) == '}') {
                depth--;
            } else if (body.charAt(i) == ':' && depth == 0) {
                return i;
            }
        }
        return -1;
    }

    /** Every property name visible through {@link #get}. */
    public java.util.Set<String> names() {
        java.util.Set<String> names = new java.util.LinkedHashSet<>();
        context.iterateNames().forEachRemaining(names::add);
        extra.forEach(source -> names.addAll(source.getPropertyNames()));
        return names;
    }
}
