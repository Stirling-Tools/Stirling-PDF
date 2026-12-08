package stirling.software.common.configuration;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;

import org.eclipse.microprofile.config.Config;
import org.eclipse.microprofile.config.ConfigProvider;

import jakarta.enterprise.context.ApplicationScoped;

/**
 * Property and profile lookups with relaxed key matching. Profiles are the build flavor chain
 * ({@code default}, {@code security}, {@code saas}) plus the Quarkus profile.
 */
@ApplicationScoped
public class Environment {

    private volatile RelaxedConfigBinder binder;

    private RelaxedConfigBinder binder() {
        RelaxedConfigBinder b = binder;
        if (b == null) {
            b = new RelaxedConfigBinder(config());
            binder = b;
        }
        return b;
    }

    private static Config config() {
        return ConfigProvider.getConfig();
    }

    public String getProperty(String key) {
        Optional<String> exact = config().getOptionalValue(key, String.class);
        return exact.orElseGet(() -> binder().lookup(key));
    }

    public String getProperty(String key, String defaultValue) {
        String value = getProperty(key);
        return value != null ? value : defaultValue;
    }

    public <T> T getProperty(String key, Class<T> type) {
        String value = getProperty(key);
        return value == null
                ? null
                : type.cast(
                        RelaxedConfigBinder.convert(
                                value, type == Boolean.class ? Boolean.class : type));
    }

    public <T> T getProperty(String key, Class<T> type, T defaultValue) {
        T value = getProperty(key, type);
        return value != null ? value : defaultValue;
    }

    public String getRequiredProperty(String key) {
        String value = getProperty(key);
        if (value == null) {
            throw new IllegalStateException("Required key '" + key + "' not found");
        }
        return value;
    }

    public boolean containsProperty(String key) {
        return getProperty(key) != null;
    }

    public String[] getActiveProfiles() {
        String flavor = config().getOptionalValue("stirling.flavor", String.class).orElse("core");
        java.util.LinkedHashSet<String> chain = new java.util.LinkedHashSet<>();
        switch (flavor) {
            case "saas" -> chain.addAll(List.of("security", "saas"));
            case "proprietary" -> chain.add("security");
            default -> chain.add("default");
        }
        // Quarkus profiles plus the legacy SPRING_PROFILES_ACTIVE, both comma-separated
        String quarkusProfile =
                config().getOptionalValue("quarkus.profile", String.class).orElse("prod");
        String springProfiles =
                config().getOptionalValue("spring.profiles.active", String.class).orElse("");
        for (String p : (quarkusProfile + "," + springProfiles).split(",")) {
            String name = p.trim();
            if (!name.isEmpty() && !"prod".equals(name)) {
                chain.add(name);
            }
        }
        return chain.toArray(String[]::new);
    }

    public String[] getDefaultProfiles() {
        return new String[] {"default"};
    }

    /** Spring-style expression: {@code a}, {@code !a}, {@code a & b}, {@code a | b}. */
    public boolean matchesProfiles(String... expressions) {
        for (String expression : expressions) {
            if (matches(expression.trim())) {
                return true;
            }
        }
        return false;
    }

    public boolean acceptsProfiles(String... profiles) {
        return matchesProfiles(profiles);
    }

    private boolean matches(String expression) {
        if (expression.contains("|")) {
            return Arrays.stream(expression.split("\\|")).anyMatch(e -> matches(e.trim()));
        }
        if (expression.contains("&")) {
            return Arrays.stream(expression.split("&")).allMatch(e -> matches(e.trim()));
        }
        if (expression.startsWith("!")) {
            return !matches(expression.substring(1).trim());
        }
        return Arrays.asList(getActiveProfiles()).contains(expression);
    }

    public String resolvePlaceholders(String text) {
        StringBuilder out = new StringBuilder();
        int i = 0;
        while (i < text.length()) {
            int start = text.indexOf("${", i);
            if (start < 0) {
                out.append(text, i, text.length());
                break;
            }
            int end = text.indexOf('}', start);
            if (end < 0) {
                out.append(text, i, text.length());
                break;
            }
            out.append(text, i, start);
            String body = text.substring(start + 2, end);
            int colon = body.indexOf(':');
            String key = colon < 0 ? body : body.substring(0, colon);
            String fallback = colon < 0 ? null : body.substring(colon + 1);
            String value = getProperty(key, fallback);
            out.append(value != null ? value : text.substring(start, end + 1));
            i = end + 1;
        }
        return out.toString();
    }
}
