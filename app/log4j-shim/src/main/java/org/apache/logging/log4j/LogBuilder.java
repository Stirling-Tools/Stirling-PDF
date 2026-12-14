package org.apache.logging.log4j;

import org.apache.logging.log4j.message.Message;
import org.apache.logging.log4j.util.Supplier;

/** Fluent builder subset declared by POI 5.5.1 / xmlbeans 5.3.0 call sites (scan-verified). */
public interface LogBuilder {
    void log(CharSequence message);

    void log(String message);

    void log(String message, Object param);

    void log(String message, Object param1, Object param2);

    void log(String message, Object param1, Object param2, Object param3);

    void log(String message, Object param1, Object param2, Object param3, Object param4);

    void log(String message, Object... params);

    void log(Message message);

    void log(Supplier<Message> messageSupplier);

    void log(String message, Supplier<?>[] params);

    LogBuilder withThrowable(Throwable throwable);

    default LogBuilder withMarker(final Marker marker) {
        return this;
    }

    default LogBuilder withLevel(final Level level) {
        return this;
    }
}
