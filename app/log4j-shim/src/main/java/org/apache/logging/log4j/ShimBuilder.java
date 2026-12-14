package org.apache.logging.log4j;

import org.apache.logging.log4j.message.Message;
import org.apache.logging.log4j.util.Supplier;

/**
 * Shared fluent builder. Lives behind interface defaults (atLevel) exactly like
 * real log4j-api, so POI NoOpLogger inherits a working builder that funnels
 * into its own log(Level,String,Object...) no-op.
 */
final class ShimBuilder implements LogBuilder {
    private final Logger logger;
    private final Level level;
    private Throwable throwable;

    ShimBuilder(final Logger logger, final Level level) {
        this.logger = logger;
        this.level = level;
    }

    @Override
    public LogBuilder withThrowable(final Throwable t) {
        this.throwable = t;
        return this;
    }

    private void emit(final String message, final Object[] params) {
        if (throwable == null) {
            logger.log(level, message, params == null ? new Object[0] : params);
            return;
        }
        final Object[] args = params == null ? new Object[]{throwable} : append(params, throwable);
        logger.log(level, message, args);
    }

    private static Object[] append(final Object[] params, final Object last) {
        final Object[] out = new Object[params.length + 1];
        System.arraycopy(params, 0, out, 0, params.length);
        out[params.length] = last;
        return out;
    }

    @Override
    public void log(final CharSequence message) {
        if (message != null) {
            emit(message.toString(), null);
        }
    }

    @Override
    public void log(final String message) {
        emit(message, null);
    }

    @Override
    public void log(final String message, final Object p1) {
        emit(message, new Object[]{p1});
    }

    @Override
    public void log(final String message, final Object p1, final Object p2) {
        emit(message, new Object[]{p1, p2});
    }

    @Override
    public void log(final String message, final Object p1, final Object p2, final Object p3) {
        emit(message, new Object[]{p1, p2, p3});
    }

    @Override
    public void log(final String message, final Object p1, final Object p2, final Object p3, final Object p4) {
        emit(message, new Object[]{p1, p2, p3, p4});
    }

    @Override
    public void log(final String message, final Object... params) {
        emit(message, params);
    }

    @Override
    public void log(final Message message) {
        if (message != null) {
            emit(message.getFormattedMessage(), null);
        }
    }

    @Override
    public void log(final Supplier<Message> messageSupplier) {
        if (!logger.isEnabled(level) || messageSupplier == null) {
            return;
        }
        final Message m = messageSupplier.get();
        if (m != null) {
            emit(m.getFormattedMessage(), null);
        }
    }

    @Override
    public void log(final String message, final Supplier<?>[] params) {
        if (!logger.isEnabled(level)) {
            return;
        }
        final Object[] args = new Object[params == null ? 0 : params.length];
        for (int i = 0; i < args.length; i++) {
            args[i] = params[i] == null ? null : params[i].get();
        }
        emit(message, args);
    }
}
