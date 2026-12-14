package org.apache.logging.log4j;

/**
 * Binary-compatible subset of log4j-api Logger. Only getName/isEnabled/log are
 * abstract; every classic/fluent overload is a default delegating to them, so
 * implementations of the full real interface (POI NoOpLogger) still satisfy it.
 */
public interface Logger {
    String getName();

    boolean isEnabled(Level level);

    void log(Level level, String message, Object... params);

    // Fluent entry points are defaults (as in real log4j-api) funnelling into
    // atLevel -> ShimBuilder -> log(Level,String,Object...). POI's NoOpLogger
    // only implements the abstract core above and inherits these defaults;
    // declaring them abstract breaks it with AbstractMethodError.
    default LogBuilder atLevel(final Level level) {
        return new ShimBuilder(this, level);
    }

    default LogBuilder atTrace() { return atLevel(Level.TRACE); }
    default LogBuilder atDebug() { return atLevel(Level.DEBUG); }
    default LogBuilder atInfo() { return atLevel(Level.INFO); }
    default LogBuilder atWarn() { return atLevel(Level.WARN); }
    default LogBuilder atError() { return atLevel(Level.ERROR); }
    default LogBuilder atFatal() { return atLevel(Level.FATAL); }

    default boolean isTraceEnabled() { return isEnabled(Level.TRACE); }
    default boolean isDebugEnabled() { return isEnabled(Level.DEBUG); }
    default boolean isInfoEnabled() { return isEnabled(Level.INFO); }
    default boolean isWarnEnabled() { return isEnabled(Level.WARN); }
    default boolean isErrorEnabled() { return isEnabled(Level.ERROR); }
    default boolean isFatalEnabled() { return isEnabled(Level.FATAL); }

    default void trace(final String msg) { log(Level.TRACE, msg); }
    default void trace(final String msg, final Object p1) { log(Level.TRACE, msg, p1); }
    default void trace(final String msg, final Object p1, final Object p2) { log(Level.TRACE, msg, p1, p2); }
    default void trace(final String msg, final Object... p) { log(Level.TRACE, msg, p); }
    default void trace(final String msg, final Throwable t) { log(Level.TRACE, msg, t); }

    default void debug(final String msg) { log(Level.DEBUG, msg); }
    default void debug(final String msg, final Object p1) { log(Level.DEBUG, msg, p1); }
    default void debug(final String msg, final Object p1, final Object p2) { log(Level.DEBUG, msg, p1, p2); }
    default void debug(final String msg, final Object... p) { log(Level.DEBUG, msg, p); }
    default void debug(final String msg, final Throwable t) { log(Level.DEBUG, msg, t); }

    default void info(final String msg) { log(Level.INFO, msg); }
    default void info(final String msg, final Object p1) { log(Level.INFO, msg, p1); }
    default void info(final String msg, final Object p1, final Object p2) { log(Level.INFO, msg, p1, p2); }
    default void info(final String msg, final Object... p) { log(Level.INFO, msg, p); }
    default void info(final String msg, final Throwable t) { log(Level.INFO, msg, t); }

    default void warn(final String msg) { log(Level.WARN, msg); }
    default void warn(final String msg, final Object p1) { log(Level.WARN, msg, p1); }
    default void warn(final String msg, final Object p1, final Object p2) { log(Level.WARN, msg, p1, p2); }
    default void warn(final String msg, final Object... p) { log(Level.WARN, msg, p); }
    default void warn(final String msg, final Throwable t) { log(Level.WARN, msg, t); }

    default void error(final String msg) { log(Level.ERROR, msg); }
    default void error(final String msg, final Object p1) { log(Level.ERROR, msg, p1); }
    default void error(final String msg, final Object p1, final Object p2) { log(Level.ERROR, msg, p1, p2); }
    default void error(final String msg, final Object... p) { log(Level.ERROR, msg, p); }
    default void error(final String msg, final Throwable t) { log(Level.ERROR, msg, t); }

    default void fatal(final String msg) { log(Level.FATAL, msg); }
    default void fatal(final String msg, final Object p1) { log(Level.FATAL, msg, p1); }
    default void fatal(final String msg, final Object... p) { log(Level.FATAL, msg, p); }
    default void fatal(final String msg, final Throwable t) { log(Level.FATAL, msg, t); }
}
