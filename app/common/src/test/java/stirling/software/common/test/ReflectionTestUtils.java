package stirling.software.common.test;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

/** Minimal stand-in for spring-test's ReflectionTestUtils (field access and method calls). */
public final class ReflectionTestUtils {

    private ReflectionTestUtils() {}

    public static void setField(Object target, String name, Object value) {
        Class<?> type = target instanceof Class<?> c ? c : target.getClass();
        Field field = findField(type, name);
        try {
            field.setAccessible(true);
            field.set(Modifier.isStatic(field.getModifiers()) ? null : target, value);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    public static void setField(Class<?> type, String name, Object value) {
        setField((Object) type, name, value);
    }

    public static Object getField(Object target, String name) {
        Class<?> type = target instanceof Class<?> c ? c : target.getClass();
        Field field = findField(type, name);
        try {
            field.setAccessible(true);
            return field.get(Modifier.isStatic(field.getModifiers()) ? null : target);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    public static Object getField(Class<?> type, String name) {
        return getField((Object) type, name);
    }

    @SuppressWarnings("unchecked")
    public static <T> T invokeMethod(Object target, String name, Object... args) {
        Class<?> type = target instanceof Class<?> c ? c : target.getClass();
        Method method = findMethod(type, name, args);
        try {
            method.setAccessible(true);
            return (T)
                    method.invoke(Modifier.isStatic(method.getModifiers()) ? null : target, args);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof RuntimeException re) throw re;
            if (cause instanceof Error err) throw err;
            throw new IllegalStateException(cause);
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Field findField(Class<?> type, String name) {
        for (Class<?> c = type; c != null; c = c.getSuperclass()) {
            try {
                return c.getDeclaredField(name);
            } catch (NoSuchFieldException ignored) {
                // keep walking up
            }
        }
        throw new IllegalArgumentException("No field '" + name + "' on " + type);
    }

    private static Method findMethod(Class<?> type, String name, Object[] args) {
        for (Class<?> c = type; c != null; c = c.getSuperclass()) {
            for (Method m : c.getDeclaredMethods()) {
                if (m.getName().equals(name) && matches(m.getParameterTypes(), args)) {
                    return m;
                }
            }
        }
        throw new IllegalArgumentException("No method '" + name + "' on " + type);
    }

    private static boolean matches(Class<?>[] params, Object[] args) {
        if (params.length != args.length) return false;
        for (int i = 0; i < params.length; i++) {
            if (args[i] == null) {
                if (params[i].isPrimitive()) return false;
                continue;
            }
            if (!box(params[i]).isInstance(args[i])) return false;
        }
        return true;
    }

    private static Class<?> box(Class<?> t) {
        if (!t.isPrimitive()) return t;
        if (t == int.class) return Integer.class;
        if (t == long.class) return Long.class;
        if (t == boolean.class) return Boolean.class;
        if (t == double.class) return Double.class;
        if (t == float.class) return Float.class;
        if (t == short.class) return Short.class;
        if (t == byte.class) return Byte.class;
        if (t == char.class) return Character.class;
        return Void.class;
    }
}
