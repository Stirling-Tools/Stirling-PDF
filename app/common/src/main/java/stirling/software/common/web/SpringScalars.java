package stirling.software.common.web;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.Locale;
import java.util.Set;

/**
 * Spring's text-to-number and text-to-boolean rules (NumberUtils and CustomBooleanEditor), so a
 * request value binds, or fails with the same message, as it did before the Quarkus move.
 */
public final class SpringScalars {

    private static final Set<String> TRUE = Set.of("true", "on", "yes", "1");
    private static final Set<String> FALSE = Set.of("false", "off", "no", "0");

    private SpringScalars() {}

    /** Whether {@code type} is a number or boolean these rules cover. */
    public static boolean supports(Class<?> type) {
        Class<?> boxed = box(type);
        return boxed == Boolean.class
                || boxed == Byte.class
                || boxed == Short.class
                || boxed == Integer.class
                || boxed == Long.class
                || boxed == Float.class
                || boxed == Double.class
                || boxed == BigInteger.class
                || boxed == BigDecimal.class;
    }

    /** Spring's trimmed reading of {@code text}; blank text is the caller's to handle. */
    public static String canonical(Class<?> type, String text) {
        Class<?> boxed = box(type);
        if (boxed == Boolean.class) {
            return Boolean.toString(parseBoolean(text));
        }
        return parseNumber(boxed, text).toString();
    }

    /** Spring's CustomBooleanEditor: true/on/yes/1 and false/off/no/0, case-insensitive. */
    public static boolean parseBoolean(String text) {
        String input = text == null ? "" : text.trim().toLowerCase(Locale.ROOT);
        if (TRUE.contains(input)) {
            return true;
        }
        if (FALSE.contains(input)) {
            return false;
        }
        throw new IllegalArgumentException("Invalid boolean value [" + text + "]");
    }

    /** Spring's NumberUtils.parseNumber: all whitespace removed, hex accepted for integers. */
    static Number parseNumber(Class<?> boxed, String text) {
        String trimmed = text == null ? "" : text.replaceAll("\\s", "");
        boolean hex = isHex(trimmed);
        if (boxed == Byte.class) {
            return hex ? Byte.decode(trimmed) : Byte.valueOf(trimmed);
        }
        if (boxed == Short.class) {
            return hex ? Short.decode(trimmed) : Short.valueOf(trimmed);
        }
        if (boxed == Integer.class) {
            return hex ? Integer.decode(trimmed) : Integer.valueOf(trimmed);
        }
        if (boxed == Long.class) {
            return hex ? Long.decode(trimmed) : Long.valueOf(trimmed);
        }
        if (boxed == BigInteger.class) {
            return hex ? decodeBigInteger(trimmed) : new BigInteger(trimmed);
        }
        if (boxed == Float.class) {
            return Float.valueOf(trimmed);
        }
        if (boxed == Double.class) {
            return Double.valueOf(trimmed);
        }
        return new BigDecimal(trimmed);
    }

    private static boolean isHex(String value) {
        int index = value.startsWith("-") ? 1 : 0;
        return value.startsWith("0x", index)
                || value.startsWith("0X", index)
                || value.startsWith("#", index);
    }

    private static BigInteger decodeBigInteger(String value) {
        boolean negative = value.startsWith("-");
        int index = negative ? 1 : 0;
        int skip = value.startsWith("#", index) ? 1 : 2;
        BigInteger result = new BigInteger(value.substring(index + skip), 16);
        return negative ? result.negate() : result;
    }

    static Class<?> box(Class<?> type) {
        if (!type.isPrimitive()) {
            return type;
        }
        if (type == boolean.class) return Boolean.class;
        if (type == byte.class) return Byte.class;
        if (type == short.class) return Short.class;
        if (type == int.class) return Integer.class;
        if (type == long.class) return Long.class;
        if (type == float.class) return Float.class;
        if (type == double.class) return Double.class;
        return type;
    }
}
