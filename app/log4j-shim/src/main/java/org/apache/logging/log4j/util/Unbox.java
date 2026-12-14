package org.apache.logging.log4j.util;

/**
 * Boxing helper used by POI logging call sites. Real Unbox returns a pooled
 * StringBuilder; this returns a fresh one (same observable values, no pooling).
 */
public final class Unbox {
    private Unbox() {
    }

    public static StringBuilder box(final byte value) {
        return new StringBuilder().append(value);
    }

    public static StringBuilder box(final short value) {
        return new StringBuilder().append(value);
    }

    public static StringBuilder box(final int value) {
        return new StringBuilder().append(value);
    }

    public static StringBuilder box(final long value) {
        return new StringBuilder().append(value);
    }

    public static StringBuilder box(final char value) {
        return new StringBuilder().append(value);
    }

    public static StringBuilder box(final boolean value) {
        return new StringBuilder().append(value);
    }

    public static StringBuilder box(final float value) {
        return new StringBuilder().append(value);
    }

    public static StringBuilder box(final double value) {
        return new StringBuilder().append(value);
    }
}
