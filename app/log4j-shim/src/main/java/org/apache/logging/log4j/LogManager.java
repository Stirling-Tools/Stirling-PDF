package org.apache.logging.log4j;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import org.apache.logging.log4j.spi.ExtendedLogger;
import org.apache.logging.log4j.spi.LoggerContext;
import org.apache.logging.log4j.spi.LoggerContextFactory;
import org.apache.logging.log4j.util.StackLocatorUtil;

/**
 * getContext() returns a shim spi.LoggerContext, never a core.LoggerContext
 * (absent by design), so Boot/Micrometer log4j2 probes evaluate not-present.
 */
public final class LogManager {
    private static final ConcurrentMap<String, Logger> LOGGERS = new ConcurrentHashMap<>();
    private static final LoggerContext CONTEXT = new ShimContext();
    private static final LoggerContextFactory FACTORY = new ShimFactory();

    private LogManager() {
    }

    public static Logger getLogger(final Class<?> clazz) {
        return getLogger(clazz == null ? "null" : clazz.getName());
    }

    public static Logger getLogger(final String name) {
        final String key = name == null ? "null" : name;
        Logger logger = LOGGERS.get(key);
        if (logger == null) {
            logger = new ShimLogger(key);
            final Logger prev = LOGGERS.putIfAbsent(key, logger);
            if (prev != null) {
                logger = prev;
            }
        }
        return logger;
    }

    public static Logger getLogger() {
        final Class<?> caller = StackLocatorUtil.getCallerClass();
        return getLogger(caller == null ? "log4j-shim" : caller.getName());
    }

    public static LoggerContext getContext(final boolean currentContext) {
        return CONTEXT;
    }

    public static LoggerContext getContext(final ClassLoader loader, final boolean currentContext) {
        return CONTEXT;
    }

    public static LoggerContextFactory getFactory() {
        return FACTORY;
    }

    private static final class ShimContext implements LoggerContext {
        @Override
        public ExtendedLogger getLogger(final String name) {
            return (ExtendedLogger) LogManager.getLogger(name);
        }
    }

    private static final class ShimFactory implements LoggerContextFactory {
        @Override
        public LoggerContext getContext() {
            return CONTEXT;
        }

        @Override
        public boolean isClassLoaderDependent() {
            return false;
        }
    }
}
