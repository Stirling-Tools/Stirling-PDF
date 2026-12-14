package org.apache.logging.log4j.spi;

public interface LoggerContextFactory {
    LoggerContext getContext();

    boolean isClassLoaderDependent();
}
