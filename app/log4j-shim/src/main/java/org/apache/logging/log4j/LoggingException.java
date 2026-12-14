package org.apache.logging.log4j;

public class LoggingException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public LoggingException(final String message) {
        super(message);
    }

    public LoggingException(final String message, final Throwable cause) {
        super(message, cause);
    }
}
