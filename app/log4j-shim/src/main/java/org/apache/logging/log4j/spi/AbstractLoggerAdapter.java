package org.apache.logging.log4j.spi;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import org.apache.logging.log4j.LogManager;

public abstract class AbstractLoggerAdapter<T> implements LoggerAdapter<T> {
    private final ConcurrentMap<String, T> loggers = new ConcurrentHashMap<>();
    private volatile LoggerContext context;

    protected AbstractLoggerAdapter() {
    }

    protected abstract LoggerContext getContext();

    protected LoggerContext getContext(final Class<?> clazz) {
        return LogManager.getContext(false);
    }

    protected abstract T newLogger(String name, LoggerContext context);

    @Override
    public T getLogger(final String name) {
        T logger = loggers.get(name);
        if (logger == null) {
            LoggerContext ctx = context;
            if (ctx == null) {
                ctx = getContext();
                context = ctx;
            }
            logger = newLogger(name, ctx);
            final T prev = loggers.putIfAbsent(name, logger);
            if (prev != null) {
                logger = prev;
            }
        }
        return logger;
    }

    @Override
    public void close() {
        loggers.clear();
        context = null;
    }
}
