package org.apache.logging.log4j.message;

import org.apache.logging.log4j.util.Supplier;

public final class SimpleMessage implements Message {
    private final String message;

    public SimpleMessage(final CharSequence message) {
        this.message = message == null ? null : message.toString();
    }

    public SimpleMessage(final String message) {
        this.message = message;
    }

    public SimpleMessage(final Object message) {
        this.message = String.valueOf(message);
    }

    public SimpleMessage(final Supplier<?> supplier) {
        final Object v = supplier == null ? null : supplier.get();
        this.message = v == null ? null : v.toString();
    }

    @Override
    public String getFormattedMessage() {
        return message;
    }

    @Override
    public String toString() {
        return message == null ? "" : message;
    }

    /** {} substitution used by StringFormattedMessage when no %-format is present. */
    static String formatBraces(final String pattern, final Object[] args) {
        if (pattern == null) {
            return null;
        }
        if (args == null || args.length == 0) {
            return pattern;
        }
        final StringBuilder sb = new StringBuilder(pattern.length() + 32);
        int argIdx = 0;
        int i = 0;
        while (i < pattern.length()) {
            if (pattern.charAt(i) == '{' && i + 1 < pattern.length() && pattern.charAt(i + 1) == '}'
                    && argIdx < args.length) {
                sb.append(String.valueOf(args[argIdx++]));
                i += 2;
            } else {
                sb.append(pattern.charAt(i++));
            }
        }
        return sb.toString();
    }
}
