package org.apache.logging.log4j.spi;

import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.Logger;
import org.apache.logging.log4j.Marker;
import org.apache.logging.log4j.message.Message;

/** Subset of real spi.ExtendedLogger exercised by commons-logging Log4jApiLogFactory. */
public interface ExtendedLogger extends Logger {
    boolean isEnabled(Level level, Marker marker, String message);

    void logIfEnabled(String fqcn, Level level, Marker marker, Message message, Throwable throwable);

    void logIfEnabled(String fqcn, Level level, Marker marker, CharSequence message, Throwable throwable);

    void logIfEnabled(String fqcn, Level level, Marker marker, Object message, Throwable throwable);
}
