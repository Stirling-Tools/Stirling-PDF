package org.apache.logging.log4j.message;

import java.util.IllegalFormatException;

public final class StringFormattedMessage implements Message {
    private final String pattern;
    private final Object[] args;

    public StringFormattedMessage(final String pattern, final Object... args) {
        this.pattern = pattern;
        this.args = args;
    }

    @Override
    public String getFormattedMessage() {
        if (pattern == null) {
            return null;
        }
        if (args == null || args.length == 0) {
            return pattern;
        }
        if (pattern.indexOf('%') >= 0) {
            try {
                return String.format(pattern, args);
            } catch (final IllegalFormatException e) {
                return SimpleMessage.formatBraces(pattern, args);
            }
        }
        return SimpleMessage.formatBraces(pattern, args);
    }

    @Override
    public Object[] getParameters() {
        return args;
    }

    @Override
    public String toString() {
        final String f = getFormattedMessage();
        return f == null ? "" : f;
    }
}
