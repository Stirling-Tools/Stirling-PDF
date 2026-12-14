package org.apache.logging.log4j.message;

public interface Message {
    String getFormattedMessage();

    default String getFormat() {
        return "";
    }

    default Object[] getParameters() {
        return null;
    }

    default Throwable getThrowable() {
        return null;
    }
}
