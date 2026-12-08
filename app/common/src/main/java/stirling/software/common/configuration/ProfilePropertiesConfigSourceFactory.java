package stirling.software.common.configuration;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

import org.eclipse.microprofile.config.spi.ConfigSource;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigSourceFactory;
import io.smallrye.config.ConfigValue;

import lombok.extern.slf4j.Slf4j;

/**
 * Loads Spring-style {@code application-<profile>.properties} for the flavor chain (security, saas)
 * and {@code spring.profiles.active}, later profiles winning, between application.properties and
 * settings.yml. Translates the Spring keys Quarkus reads under other names.
 */
@Slf4j
public class ProfilePropertiesConfigSourceFactory implements ConfigSourceFactory {

    static final int BASE_ORDINAL = 252;
    // Spring's SaasMcpPinsPostProcessor: saas mcp.* beat settings.yml, env vars still win
    static final int SAAS_MCP_PINS_ORDINAL = 295;
    static final List<String> PERSISTENCE_UNITS = List.of("h2", "postgresql");
    private static final String IMPORT_KEY = "spring.config.import";

    @Override
    public Iterable<ConfigSource> getConfigSources(ConfigSourceContext context) {
        Map<String, Map<String, String>> files = new LinkedHashMap<>();
        Map<String, String> saasProps = null;
        for (String profile :
                profiles(
                        value(context, "stirling.flavor"),
                        value(context, "spring.profiles.include"),
                        value(context, "spring.profiles.active"))) {
            String file = "application-" + profile + ".properties";
            Map<String, String> props = read(file);
            if (props == null) {
                continue;
            }
            files.put(file, props);
            for (String imported : imports(props.get(IMPORT_KEY))) {
                Map<String, String> extra = read(imported);
                if (extra != null) {
                    files.put(imported, extra);
                }
            }
            if ("saas".equals(profile)) {
                saasProps = props;
            }
        }
        Set<String> emptyDefaults = emptyDefaultKeys(files.values());
        List<ConfigSource> sources = new ArrayList<>();
        int ordinal = BASE_ORDINAL;
        for (Map.Entry<String, Map<String, String>> e : files.entrySet()) {
            Map<String, String> props = translate(optionalReferences(e.getValue(), emptyDefaults));
            sources.add(
                    new SettingsConfigSourceProvider.MapConfigSource(
                            "profile:" + e.getKey(), ordinal++, props));
        }
        if (saasProps != null) {
            Map<String, String> pins = new LinkedHashMap<>();
            saasProps.forEach(
                    (k, v) -> {
                        if (k.startsWith("mcp.")) {
                            pins.put(k, v);
                        }
                    });
            sources.add(
                    new SettingsConfigSourceProvider.MapConfigSource(
                            "saasMcpPins", SAAS_MCP_PINS_ORDINAL, pins));
        }
        sources.add(
                new SettingsConfigSourceProvider.MapConfigSource(
                        "jpaPropertiesEnv", 300, hibernateOnly(jpaFromEnv(System.getenv()))));
        Map<String, String> sys = new LinkedHashMap<>();
        System.getProperties().forEach((k, v) -> sys.put(String.valueOf(k), String.valueOf(v)));
        sources.add(
                new SettingsConfigSourceProvider.MapConfigSource(
                        "jpaPropertiesSys", 400, hibernateOnly(sys)));
        return sources;
    }

    /** Spring's env map binding: SPRING_JPA_PROPERTIES_A_B is spring.jpa.properties.a.b. */
    static Map<String, String> jpaFromEnv(Map<String, String> env) {
        String prefix = "SPRING_JPA_PROPERTIES_";
        Map<String, String> out = new LinkedHashMap<>();
        env.forEach(
                (k, v) -> {
                    if (k.startsWith(prefix) && k.length() > prefix.length()) {
                        String key = k.substring(prefix.length()).toLowerCase().replace('_', '.');
                        out.put("spring.jpa.properties." + key, v);
                    }
                });
        return out;
    }

    // Env and -D spring.jpa.properties.* still reach Hibernate, outranking the profile files
    private static Map<String, String> hibernateOnly(Map<String, String> props) {
        Map<String, String> jpa = new LinkedHashMap<>();
        props.forEach(
                (k, v) -> {
                    if (k.startsWith("spring.jpa.properties.")) {
                        jpa.put(k, v);
                    }
                });
        Map<String, String> out = translate(jpa);
        jpa.keySet().forEach(out::remove);
        return out;
    }

    private static final java.util.regex.Pattern EMPTY_DEFAULT =
            java.util.regex.Pattern.compile("^\\$\\{[^{}]+:}$");

    /** Keys like {@code a=${ENV:}}: Spring saw "", MicroProfile sees missing. */
    static Set<String> emptyDefaultKeys(Iterable<Map<String, String>> files) {
        Set<String> keys = new LinkedHashSet<>();
        for (Map<String, String> props : files) {
            props.forEach(
                    (k, v) -> {
                        if (v != null && EMPTY_DEFAULT.matcher(v.trim()).matches()) {
                            keys.add(k);
                        }
                    });
        }
        return keys;
    }

    /** References to those keys become {@code ${key:}} so dependents expand to "" as in Spring. */
    static Map<String, String> optionalReferences(Map<String, String> props, Set<String> keys) {
        if (keys.isEmpty()) {
            return props;
        }
        Map<String, String> out = new LinkedHashMap<>();
        props.forEach(
                (k, v) -> {
                    String value = v;
                    for (String key : keys) {
                        value = value.replace("${" + key + "}", "${" + key + ":}");
                    }
                    out.put(k, value);
                });
        return out;
    }

    @Override
    public java.util.OptionalInt getPriority() {
        // Factories cannot see each other; LayeredFactoryConfig reads these directly
        return java.util.OptionalInt.of(290);
    }

    /**
     * The flavor's profile chain, then spring.profiles.include and .active, as Spring ordered them.
     */
    static Set<String> profiles(String flavor, String... springProfiles) {
        Set<String> out = new LinkedHashSet<>();
        if ("saas".equals(flavor)) {
            out.add("security");
            out.add("saas");
        } else if ("proprietary".equals(flavor)) {
            out.add("security");
        }
        for (String list : springProfiles) {
            if (list == null) {
                continue;
            }
            for (String p : list.split(",")) {
                if (!p.isBlank()) {
                    out.add(p.trim());
                }
            }
        }
        return out;
    }

    static List<String> imports(String raw) {
        List<String> out = new ArrayList<>();
        if (raw == null) {
            return out;
        }
        for (String part : raw.split(",")) {
            String p = part.trim();
            if (p.startsWith("optional:")) {
                p = p.substring("optional:".length());
            }
            if (p.startsWith("classpath:")) {
                out.add(p.substring("classpath:".length()));
            } else if (!p.isEmpty()) {
                log.warn("Ignoring unsupported spring.config.import location {}", p);
            }
        }
        return out;
    }

    /** Spring names Quarkus reads elsewhere: log levels and raw Hibernate properties. */
    static Map<String, String> translate(Map<String, String> props) {
        Map<String, String> out = new LinkedHashMap<>(props);
        props.forEach(
                (k, v) -> {
                    if (k.startsWith("logging.level.")) {
                        String category = k.substring("logging.level.".length());
                        out.put("quarkus.log.category.\"" + category + "\".level", v);
                    } else if (k.startsWith("spring.jpa.properties.")) {
                        String hibernate = k.substring("spring.jpa.properties.".length());
                        for (String unit : PERSISTENCE_UNITS) {
                            out.put(
                                    "quarkus.hibernate-orm.\""
                                            + unit
                                            + "\".unsupported-properties.\""
                                            + hibernate
                                            + "\"",
                                    v);
                        }
                    }
                });
        return out;
    }

    private static Map<String, String> read(String resource) {
        ClassLoader loader = Thread.currentThread().getContextClassLoader();
        if (loader == null) {
            loader = ProfilePropertiesConfigSourceFactory.class.getClassLoader();
        }
        URL url = loader.getResource(resource);
        if (url == null) {
            return null;
        }
        Properties p = new Properties();
        try (InputStream in = url.openStream()) {
            p.load(new InputStreamReader(in, StandardCharsets.UTF_8));
        } catch (IOException e) {
            log.error("Could not read {}", resource, e);
            return null;
        }
        Map<String, String> out = new LinkedHashMap<>();
        p.stringPropertyNames().forEach(k -> out.put(k, p.getProperty(k)));
        return out;
    }

    private static String value(ConfigSourceContext context, String key) {
        ConfigValue v = context.getValue(key);
        return v == null ? null : v.getValue();
    }
}
