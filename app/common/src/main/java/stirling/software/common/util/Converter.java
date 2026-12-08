package stirling.software.common.util;

/** Converts a source value to a target type, like Spring's {@code Converter}. */
@FunctionalInterface
public interface Converter<S, T> {

    T convert(S source);
}
