package stirling.software.proprietary.data.support;

import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import org.eclipse.microprofile.config.spi.ConfigSource;

import io.smallrye.config.ConfigSourceContext;
import io.smallrye.config.ConfigSourceFactory;

import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.configuration.LayeredFactoryConfig;

/**
 * Turns {@code system.datasource.*} from settings.yml into Quarkus datasource config: the URL and
 * credentials of the selected kind, which unit is active, and {@code stirling.persistence-unit}.
 * Replaces Spring's runtime {@code DataSourceBuilder}.
 */
public class DatabaseConfigSource implements ConfigSourceFactory {

    public static final String H2 = "h2";
    public static final String POSTGRESQL = "postgresql";
    static final List<String> UNITS = List.of(H2, POSTGRESQL);
    static final String URL_TEMPLATE = "jdbc:%s://%s:%4d/%s";

    @Override
    public Iterable<ConfigSource> getConfigSources(ConfigSourceContext context) {
        Map<String, String> props = new HashMap<>();
        String unit;
        String url;
        String username;
        String password;
        if ("saas".equals(value(context, "stirling.flavor"))) {
            unit = POSTGRESQL;
            url = saasUrl(context);
            username = valueOr(context, "spring.datasource.username", "postgres");
            password = valueOr(context, "spring.datasource.password", "");
            saasPool(context, props);
        } else if (!bool(context, "system.datasource.enableCustomDatabase")) {
            unit = H2;
            String override = System.getProperty("stirling.datasource.url");
            url =
                    override != null && !override.isBlank()
                            ? override
                            : "jdbc:h2:file:"
                                    + InstallationPathConfig.getConfigPath()
                                    + "stirling-pdf-DB-2.3.232;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE;MODE=PostgreSQL";
            username = "sa";
            password = "";
        } else {
            String custom = value(context, "system.datasource.customDatabaseUrl");
            String type = value(context, "system.datasource.type");
            if (custom != null && !custom.isBlank()) {
                url = custom;
                unit = custom.startsWith("jdbc:h2:") ? H2 : POSTGRESQL;
            } else {
                unit = kind(type);
                String port = value(context, "system.datasource.port");
                url =
                        URL_TEMPLATE.formatted(
                                type,
                                value(context, "system.datasource.hostName"),
                                port == null || port.isBlank() ? 0 : Integer.parseInt(port.trim()),
                                value(context, "system.datasource.name"));
            }
            username = value(context, "system.datasource.username");
            password = value(context, "system.datasource.password");
        }
        props.put(ActivePersistenceUnit.UNIT_PROPERTY, unit);
        for (String u : UNITS) {
            boolean active = u.equals(unit);
            props.put("quarkus.datasource.\"" + u + "\".active", String.valueOf(active));
            props.put("quarkus.hibernate-orm.\"" + u + "\".active", String.valueOf(active));
        }
        if (url != null) {
            props.put("quarkus.datasource.\"" + unit + "\".jdbc.url", url);
        }
        if (username != null) {
            props.put("quarkus.datasource.\"" + unit + "\".username", username);
        }
        if (password != null) {
            props.put("quarkus.datasource.\"" + unit + "\".password", password);
        }
        // Caffeine 2LC regions are process-local: off in cluster mode or when ruled out.
        if (bool(context, "cluster.enabled")
                || "false".equalsIgnoreCase(value(context, "secondLevelCache.enabled"))) {
            String u = "quarkus.hibernate-orm.\"" + unit + "\".unsupported-properties.";
            props.put(u + "\"hibernate.cache.use_second_level_cache\"", "false");
            props.put(u + "\"jakarta.persistence.sharedCache.mode\"", "NONE");
        }
        return List.of(new MapSource(props));
    }

    /** SaaS reads Spring's keys (and SPRING_DATASOURCE_* env) so deployments keep working. */
    private static String saasUrl(ConfigSourceContext context) {
        String url = value(context, "spring.datasource.url");
        // Also runs during the build, so leave it unset; the datasource then fails boot asking for
        // a URL
        if (url == null || url.isBlank()) {
            return null;
        }
        String appName =
                valueOr(
                        context,
                        "spring.datasource.hikari.data-source-properties.ApplicationName",
                        "StirlingPDF-SaaS");
        if (url.toLowerCase(Locale.ROOT).contains("applicationname=")) {
            return url;
        }
        return url + (url.contains("?") ? "&" : "?") + "ApplicationName=" + appName;
    }

    /** Former Hikari settings mapped onto the Agroal pool. */
    private static void saasPool(ConfigSourceContext context, Map<String, String> props) {
        String p = "quarkus.datasource.\"" + POSTGRESQL + "\".jdbc.";
        String h = "spring.datasource.hikari.";
        props.put(p + "max-size", valueOr(context, h + "maximum-pool-size", "20"));
        props.put(p + "min-size", valueOr(context, h + "minimum-idle", "5"));
        props.put(
                p + "idle-removal-interval",
                millis(valueOr(context, h + "idle-timeout", "600000")));
        props.put(p + "max-lifetime", millis(valueOr(context, h + "max-lifetime", "1800000")));
        props.put(
                p + "background-validation-interval",
                millis(valueOr(context, h + "keepalive-time", "300000")));
        // Explicitly blank disables the init SQL, as Spring's ${key:default} did
        String initSql = value(context, h + "connection-init-sql");
        if (initSql == null) {
            initSql = "SET search_path TO stirling_pdf, auth, public";
        }
        if (!initSql.isBlank()) {
            props.put(p + "new-connection-sql", initSql);
        }
    }

    private static String millis(String ms) {
        return "PT" + (Long.parseLong(ms.trim()) / 1000.0) + "S";
    }

    private static String valueOr(ConfigSourceContext context, String key, String fallback) {
        String v = value(context, key);
        return v == null || v.isBlank() ? fallback : v;
    }

    /** Spring supported H2 and PostgreSQL only; anything else failed to start. */
    static String kind(String type) {
        String t = type == null ? "" : type.trim().toLowerCase(Locale.ROOT);
        if (!Set.of(H2, POSTGRESQL).contains(t)) {
            throw new IllegalStateException(type + " is not currently supported");
        }
        return t;
    }

    private static boolean bool(ConfigSourceContext context, String key) {
        return "true".equalsIgnoreCase(value(context, key));
    }

    private static String value(ConfigSourceContext context, String key) {
        return layered(context).get(key);
    }

    // One layered view per context; factories run once per config build
    private static final java.util.Map<ConfigSourceContext, LayeredFactoryConfig> LAYERED =
            java.util.Collections.synchronizedMap(new java.util.WeakHashMap<>());

    private static LayeredFactoryConfig layered(ConfigSourceContext context) {
        return LAYERED.computeIfAbsent(context, LayeredFactoryConfig::new);
    }

    /** Below env vars and system properties, so QUARKUS_DATASOURCE_* still override. */
    private record MapSource(Map<String, String> props) implements ConfigSource {
        @Override
        public Set<String> getPropertyNames() {
            return props.keySet();
        }

        @Override
        public String getValue(String name) {
            return props.get(name);
        }

        @Override
        public String getName() {
            return "stirling-datasource";
        }

        @Override
        public int getOrdinal() {
            return 280;
        }
    }
}
