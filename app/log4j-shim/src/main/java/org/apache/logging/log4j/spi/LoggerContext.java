package org.apache.logging.log4j.spi;

/** Shim context: deliberately NOT an instance of core.LoggerContext (absent by design). */
public interface LoggerContext {
    ExtendedLogger getLogger(String name);
}
