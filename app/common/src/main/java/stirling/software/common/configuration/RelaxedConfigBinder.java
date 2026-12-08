package stirling.software.common.configuration;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.eclipse.microprofile.config.Config;
import org.eclipse.microprofile.config.ConfigValue;

import lombok.extern.slf4j.Slf4j;

/**
 * Binds configuration onto a mutable JavaBean tree with Spring Boot's relaxed rules: keys match
 * case-insensitively, ignoring {@code -}; {@code SECURITY_ENABLELOGIN} matches {@code
 * security.enableLogin}; lists come from {@code a[0]}, {@code A_0_} or a comma-separated value.
 * When several spellings of one key exist, the source with the highest ordinal wins. Fields with no
 * matching key keep their initialised default.
 */
@Slf4j
public final class RelaxedConfigBinder {

    private static final Pattern ENV_INDEX = Pattern.compile("_(\\d+)(?=_|$)");
    private static final Pattern INDEXED = Pattern.compile("^(.*)\\[(\\d+)]$");
    private static final Pattern CAMEL_BOUNDARY = Pattern.compile("([a-z0-9])([A-Z])");

    private final Config config;
    private final Map<String, List<String>> namesByCanonical = new HashMap<>();
    private final Map<String, TreeMap<Integer, String>> indexedByCanonicalParent = new HashMap<>();

    public RelaxedConfigBinder(Config config) {
        this.config = config;
        for (String name : config.getPropertyNames()) {
            String canonical = canonical(name);
            namesByCanonical.computeIfAbsent(canonical, k -> new ArrayList<>()).add(name);
            Matcher m = INDEXED.matcher(canonical);
            if (m.matches()) {
                indexedByCanonicalParent
                        .computeIfAbsent(m.group(1), k -> new TreeMap<>())
                        .put(Integer.parseInt(m.group(2)), canonical);
            }
        }
    }

    /** Lower-cases, drops dashes, and turns env-style {@code A_B_0_C} into {@code a.b[0].c}. */
    static String canonical(String name) {
        String n = name;
        if (isEnvStyle(n)) {
            n = ENV_INDEX.matcher(n).replaceAll("[$1]");
            n = n.replace("]_", "].").replace('_', '.');
        }
        return n.toLowerCase(Locale.ROOT).replace("-", "");
    }

    static boolean isEnvStyle(String n) {
        return n.indexOf('.') < 0 && n.indexOf('_') >= 0 && n.equals(n.toUpperCase(Locale.ROOT));
    }

    public <T> T bind(String prefix, T target) {
        bindBean(prefix == null ? "" : prefix, target, 0);
        return target;
    }

    private void bindBean(String prefix, Object target, int depth) {
        if (depth > 12) {
            return;
        }
        for (Class<?> c = target.getClass();
                c != null && c != Object.class;
                c = c.getSuperclass()) {
            for (Field field : c.getDeclaredFields()) {
                int mod = field.getModifiers();
                if (Modifier.isStatic(mod) || Modifier.isTransient(mod) || field.isSynthetic()) {
                    continue;
                }
                String path = prefix.isEmpty() ? field.getName() : prefix + "." + field.getName();
                try {
                    bindField(path, target, field, depth);
                } catch (ReflectiveOperationException | RuntimeException e) {
                    log.warn(
                            "Could not bind configuration property '{}': {}", path, e.getMessage());
                }
            }
        }
    }

    private void bindField(String path, Object target, Field field, int depth)
            throws ReflectiveOperationException {
        Class<?> type = field.getType();
        if (isScalar(type)) {
            String raw = lookup(path);
            if (raw != null) {
                Object value = convert(raw, type);
                if (value != null || !type.isPrimitive()) {
                    set(target, field, value);
                }
            }
        } else if (Collection.class.isAssignableFrom(type)) {
            List<String> raw = lookupList(path);
            if (raw != null) {
                Class<?> element = elementType(field.getGenericType());
                Collection<Object> values =
                        Set.class.isAssignableFrom(type)
                                ? new LinkedHashSet<>()
                                : new ArrayList<>();
                for (String item : raw) {
                    values.add(convert(item, element));
                }
                set(target, field, values);
            }
        } else if (!type.isArray() && !Map.class.isAssignableFrom(type)) {
            field.setAccessible(true);
            Object nested = field.get(target);
            if (nested == null) {
                if (!hasAnyUnder(path)) {
                    return;
                }
                nested = type.getDeclaredConstructor().newInstance();
                set(target, field, nested);
            }
            bindBean(path, nested, depth + 1);
        }
    }

    private boolean hasAnyUnder(String path) {
        String c = canonical(path) + ".";
        String legacy = legacyCanonical(path) + ".";
        return namesByCanonical.keySet().stream()
                .anyMatch(k -> k.startsWith(c) || k.startsWith(legacy));
    }

    /** Highest-ordinal value among every spelling of {@code path}, or {@code null}. */
    String lookup(String path) {
        ConfigValue best = best(spellings(path));
        return best == null ? null : best.getValue();
    }

    // Spring's legacy env form also matches camelCase: SECURITY_SAML2_IDP_CERT -> idpCert
    private List<String> spellings(String path) {
        List<String> names =
                new ArrayList<>(namesByCanonical.getOrDefault(canonical(path), List.of()));
        for (String name : namesByCanonical.getOrDefault(legacyCanonical(path), List.of())) {
            if (isEnvStyle(name) && !names.contains(name)) {
                names.add(name);
            }
        }
        return names.isEmpty() ? null : names;
    }

    static String legacyCanonical(String path) {
        return canonical(CAMEL_BOUNDARY.matcher(path).replaceAll("$1.$2"));
    }

    private List<String> lookupList(String path) {
        String canonicalPath = canonical(path);
        ConfigValue plain = best(spellings(path));
        TreeMap<Integer, String> indexed = indexedByCanonicalParent.get(canonicalPath);
        int indexedOrdinal = Integer.MIN_VALUE;
        List<String> indexedValues = null;
        if (indexed != null) {
            indexedValues = new ArrayList<>();
            for (String canonicalElement : indexed.values()) {
                ConfigValue v = best(namesByCanonical.get(canonicalElement));
                if (v != null) {
                    indexedValues.add(v.getValue());
                    indexedOrdinal = Math.max(indexedOrdinal, v.getSourceOrdinal());
                }
            }
        }
        if (plain != null
                && (indexedValues == null || plain.getSourceOrdinal() >= indexedOrdinal)) {
            return splitList(plain.getValue());
        }
        return indexedValues;
    }

    private ConfigValue best(List<String> names) {
        if (names == null) {
            return null;
        }
        ConfigValue best = null;
        for (String name : names) {
            ConfigValue v = config.getConfigValue(name);
            if (v != null
                    && v.getValue() != null
                    && (best == null || v.getSourceOrdinal() > best.getSourceOrdinal())) {
                best = v;
            }
        }
        return best;
    }

    static List<String> splitList(String value) {
        List<String> out = new ArrayList<>();
        if (value == null || value.isBlank()) {
            return out;
        }
        StringBuilder current = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch == '\\' && i + 1 < value.length()) {
                current.append(value.charAt(++i));
            } else if (ch == ',') {
                out.add(current.toString().trim());
                current.setLength(0);
            } else {
                current.append(ch);
            }
        }
        out.add(current.toString().trim());
        return out;
    }

    private static boolean isScalar(Class<?> type) {
        return type.isPrimitive()
                || type == String.class
                || Number.class.isAssignableFrom(type)
                || type == Boolean.class
                || type == Character.class
                || type == java.time.Duration.class
                || type.isEnum();
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    static Object convert(String raw, Class<?> type) {
        String v = raw.trim();
        if (type == String.class) {
            return raw;
        }
        if (v.isEmpty()) {
            return null;
        }
        if (type == boolean.class || type == Boolean.class) {
            return Boolean.parseBoolean(v);
        }
        if (type == int.class || type == Integer.class) {
            return Integer.parseInt(v);
        }
        if (type == long.class || type == Long.class) {
            return Long.parseLong(v);
        }
        if (type == double.class || type == Double.class) {
            return Double.parseDouble(v);
        }
        if (type == float.class || type == Float.class) {
            return Float.parseFloat(v);
        }
        if (type == short.class || type == Short.class) {
            return Short.parseShort(v);
        }
        if (type == char.class || type == Character.class) {
            return v.charAt(0);
        }
        if (type == java.time.Duration.class) {
            return parseDuration(v);
        }
        if (type.isEnum()) {
            for (Object constant : type.getEnumConstants()) {
                String n = ((Enum) constant).name();
                if (n.equalsIgnoreCase(v)
                        || n.replace("_", "")
                                .equalsIgnoreCase(v.replace("-", "").replace("_", ""))) {
                    return constant;
                }
            }
            throw new IllegalArgumentException(
                    "Unknown value '" + v + "' for " + type.getSimpleName());
        }
        throw new IllegalArgumentException("Unsupported property type " + type.getName());
    }

    /**
     * Spring Boot duration syntax: ISO-8601, {@code 10s}/{@code 5m}/{@code 2h}/{@code 1d}, or bare
     * millis.
     */
    static java.time.Duration parseDuration(String v) {
        if (v.startsWith("P") || v.startsWith("p") || v.startsWith("-P")) {
            return java.time.Duration.parse(v.toUpperCase(Locale.ROOT));
        }
        java.util.regex.Matcher m =
                java.util.regex.Pattern.compile("^([+-]?\\d+)(ns|us|ms|s|m|h|d)?$")
                        .matcher(v.toLowerCase(Locale.ROOT));
        if (!m.matches()) {
            throw new IllegalArgumentException("'" + v + "' is not a valid duration");
        }
        long n = Long.parseLong(m.group(1));
        String unit = m.group(2) == null ? "ms" : m.group(2);
        return switch (unit) {
            case "ns" -> java.time.Duration.ofNanos(n);
            case "us" -> java.time.Duration.ofNanos(n * 1000);
            case "s" -> java.time.Duration.ofSeconds(n);
            case "m" -> java.time.Duration.ofMinutes(n);
            case "h" -> java.time.Duration.ofHours(n);
            case "d" -> java.time.Duration.ofDays(n);
            default -> java.time.Duration.ofMillis(n);
        };
    }

    private static Class<?> elementType(Type generic) {
        if (generic instanceof ParameterizedType p
                && p.getActualTypeArguments().length == 1
                && p.getActualTypeArguments()[0] instanceof Class<?> c) {
            return c;
        }
        return String.class;
    }

    private static void set(Object target, Field field, Object value)
            throws ReflectiveOperationException {
        String n = field.getName();
        String setter = "set" + Character.toUpperCase(n.charAt(0)) + n.substring(1);
        for (Method m : target.getClass().getMethods()) {
            if (m.getName().equals(setter)
                    && m.getParameterCount() == 1
                    && m.getParameterTypes()[0].isAssignableFrom(field.getType())) {
                m.invoke(target, value);
                return;
            }
        }
        field.setAccessible(true);
        field.set(target, value);
    }
}
