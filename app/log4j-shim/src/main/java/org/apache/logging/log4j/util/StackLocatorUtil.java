package org.apache.logging.log4j.util;

/** Minimal stack walk: returns the class that invoked the given caller class's frame. */
public final class StackLocatorUtil {
    private StackLocatorUtil() {
    }

    public static Class<?> getCallerClass(final Class<?> clazz) {
        final StackTraceElement[] stack = Thread.currentThread().getStackTrace();
        boolean seen = false;
        for (final StackTraceElement el : stack) {
            if (el.getClassName().equals(StackLocatorUtil.class.getName())) {
                continue;
            }
            if (seen) {
                try {
                    return Class.forName(el.getClassName(), false, clazz.getClassLoader());
                } catch (final Throwable t) {
                    return null;
                }
            }
            if (el.getClassName().equals(clazz.getName())) {
                seen = true;
            }
        }
        return null;
    }

    public static Class<?> getCallerClass() {
        final StackTraceElement[] stack = Thread.currentThread().getStackTrace();
        for (int i = 2; i < stack.length; i++) {
            final String n = stack[i].getClassName();
            if (!n.startsWith("org.apache.logging.log4j.")) {
                try {
                    return Class.forName(n, false, null);
                } catch (final Throwable t) {
                    return null;
                }
            }
        }
        return null;
    }
}
