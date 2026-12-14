package org.apache.logging.log4j;

import org.apache.logging.log4j.spi.StandardLevel;

/** Log4j2 level constants, intLevel values matching log4j-api 2.x. */
public enum Level {
    OFF(0),
    FATAL(100),
    ERROR(200),
    WARN(300),
    INFO(400),
    DEBUG(500),
    TRACE(600),
    ALL(Integer.MAX_VALUE);

    private final int intLevel;

    Level(final int intLevel) {
        this.intLevel = intLevel;
    }

    public int intLevel() {
        return intLevel;
    }

    public StandardLevel getStandardLevel() {
        switch (this) {
            case OFF: return StandardLevel.OFF;
            case FATAL: return StandardLevel.FATAL;
            case ERROR: return StandardLevel.ERROR;
            case WARN: return StandardLevel.WARN;
            case INFO: return StandardLevel.INFO;
            case DEBUG: return StandardLevel.DEBUG;
            case TRACE: return StandardLevel.TRACE;
            default: return StandardLevel.ALL;
        }
    }
}
