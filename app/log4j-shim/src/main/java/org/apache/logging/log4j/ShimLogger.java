package org.apache.logging.log4j;

import org.apache.logging.log4j.message.Message;
import org.apache.logging.log4j.spi.ExtendedLogger;
import org.apache.logging.log4j.util.Supplier;
import org.slf4j.LoggerFactory;

/**
 * Forwards to the SLF4J backend (Logback in Stirling runtime); {} placeholders are
 * shared syntax. Falls back to java.util.logging when slf4j-api is absent.
 */
final class ShimLogger implements ExtendedLogger {
    private final String name;
    private final org.slf4j.Logger delegate;
    private final java.util.logging.Logger jul;

    ShimLogger(final String name) {
        this.name = name;
        org.slf4j.Logger d = null;
        java.util.logging.Logger j = null;
        try {
            d = LoggerFactory.getLogger(name);
        } catch (final Throwable t) {
            j = java.util.logging.Logger.getLogger(name);
        }
        this.delegate = d;
        this.jul = j;
    }

    private static java.util.logging.Level julLevel(final Level level) {
        switch (level) {
            case TRACE: case ALL: return java.util.logging.Level.FINEST;
            case DEBUG: return java.util.logging.Level.FINE;
            case INFO: return java.util.logging.Level.INFO;
            case WARN: return java.util.logging.Level.WARNING;
            case ERROR: case FATAL: return java.util.logging.Level.SEVERE;
            default: return java.util.logging.Level.OFF;
        }
    }

    private static String formatBraces(final String pattern, final Object[] args, final int argCount) {
        if (pattern == null) {
            return null;
        }
        final StringBuilder sb = new StringBuilder(pattern.length() + 32);
        int idx = 0;
        int i = 0;
        while (i < pattern.length()) {
            if (pattern.charAt(i) == '{' && i + 1 < pattern.length() && pattern.charAt(i + 1) == '}'
                    && args != null && idx < argCount) {
                sb.append(String.valueOf(args[idx++]));
                i += 2;
            } else {
                sb.append(pattern.charAt(i++));
            }
        }
        return sb.toString();
    }

    @Override
    public String getName() {
        return name;
    }

    @Override
    public boolean isEnabled(final Level level) {
        if (delegate == null) {
            return jul.isLoggable(julLevel(level));
        }
        switch (level) {
            case TRACE: return delegate.isTraceEnabled();
            case DEBUG: return delegate.isDebugEnabled();
            case INFO: return delegate.isInfoEnabled();
            case WARN: return delegate.isWarnEnabled();
            case ERROR:
            case FATAL: return delegate.isErrorEnabled();
            case ALL: return delegate.isTraceEnabled();
            default: return false;
        }
    }

    private boolean enabled(final Level level) {
        return isEnabled(level);
    }

    static Object[] normalize(final Object[] params) {
        if (params == null || params.length == 0) {
            return params;
        }
        Object[] out = null;
        for (int i = 0; i < params.length; i++) {
            final Object p = params[i];
            final Object v = p instanceof Supplier ? ((Supplier<?>) p).get() : p;
            if (v != p && out == null) {
                out = params.clone();
            }
            if (out != null) {
                out[i] = v instanceof Message ? ((Message) v).getFormattedMessage() : v;
            }
        }
        return out == null ? params : out;
    }

    @Override
    public void log(final Level level, final String message, final Object... params) {
        if (!enabled(level)) {
            return;
        }
        final Object[] args = normalize(params);
        if (delegate == null) {
            Throwable thrown = null;
            int count = args == null ? 0 : args.length;
            if (count > 0 && args[count - 1] instanceof Throwable) {
                thrown = (Throwable) args[count - 1];
                count--;
            }
            final String formatted = formatBraces(message, args, count);
            if (thrown != null) {
                jul.log(julLevel(level), formatted, thrown);
            } else {
                jul.log(julLevel(level), formatted);
            }
            return;
        }
        switch (level) {
            case TRACE: case ALL:
                if (args == null || args.length == 0) delegate.trace(message);
                else delegate.trace(message, args);
                break;
            case DEBUG:
                if (args == null || args.length == 0) delegate.debug(message);
                else delegate.debug(message, args);
                break;
            case INFO:
                if (args == null || args.length == 0) delegate.info(message);
                else delegate.info(message, args);
                break;
            case WARN:
                if (args == null || args.length == 0) delegate.warn(message);
                else delegate.warn(message, args);
                break;
            case ERROR: case FATAL:
                if (args == null || args.length == 0) delegate.error(message);
                else delegate.error(message, args);
                break;
            default:
                break;
        }
    }

    void logWithThrowable(final Level level, final String message, final Object[] params, final Throwable t) {
        if (!enabled(level)) {
            return;
        }
        Object[] args = normalize(params);
        if (t != null) {
            final Object[] withT = new Object[(args == null ? 0 : args.length) + 1];
            if (args != null) {
                System.arraycopy(args, 0, withT, 0, args.length);
            }
            withT[withT.length - 1] = t;
            args = withT;
        }
        log(level, message, args == null ? new Object[0] : args);
    }

    // spi.ExtendedLogger (commons-logging Log4jApiLogFactory)
    @Override
    public boolean isEnabled(final Level level, final Marker marker, final String message) {
        return isEnabled(level);
    }

    @Override
    public void logIfEnabled(final String fqcn, final Level level, final Marker marker,
                             final Message message, final Throwable throwable) {
        if (message != null) {
            logWithThrowable(level, message.getFormattedMessage(), null, throwable);
        }
    }

    @Override
    public void logIfEnabled(final String fqcn, final Level level, final Marker marker,
                             final CharSequence message, final Throwable throwable) {
        if (message != null) {
            logWithThrowable(level, message.toString(), null, throwable);
        }
    }

    @Override
    public void logIfEnabled(final String fqcn, final Level level, final Marker marker,
                             final Object message, final Throwable throwable) {
        if (message != null) {
            logWithThrowable(level, String.valueOf(message), null, throwable);
        }
    }
}
