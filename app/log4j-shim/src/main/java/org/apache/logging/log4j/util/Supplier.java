package org.apache.logging.log4j.util;

/** Functional interface identical in shape to log4j-api util.Supplier (POI lambda target type). */
@FunctionalInterface
public interface Supplier<T> {
    T get();
}
