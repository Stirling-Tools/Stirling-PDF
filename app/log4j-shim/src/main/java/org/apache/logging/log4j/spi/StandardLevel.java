package org.apache.logging.log4j.spi;

/** Mirror of log4j-api spi.StandardLevel ordering (ordinal used by Micrometer). */
public enum StandardLevel {
    OFF,
    FATAL,
    ERROR,
    WARN,
    INFO,
    DEBUG,
    TRACE,
    ALL
}
