package stirling.software.common.util;

import java.lang.annotation.Annotation;
import java.lang.reflect.AnnotatedElement;
import java.lang.reflect.Method;
import java.util.HashSet;
import java.util.Set;

/**
 * Spring's {@code AnnotationUtils.findAnnotation}: direct, meta-annotated, and inherited from
 * superclasses and interfaces. CDI subclasses and client proxies resolve to the user class.
 */
public final class Annotations {

    private Annotations() {}

    public static Class<?> userClass(Class<?> type) {
        Class<?> c = type;
        while (c != null
                && (c.getName().endsWith("_Subclass") || c.getName().endsWith("_ClientProxy"))) {
            c = c.getSuperclass();
        }
        return c == null ? type : c;
    }

    public static <A extends Annotation> A find(Class<?> type, Class<A> annotation) {
        for (Class<?> c = userClass(type); c != null && c != Object.class; c = c.getSuperclass()) {
            A found = onElement(c, annotation, new HashSet<>());
            if (found != null) return found;
            for (Class<?> i : c.getInterfaces()) {
                A fromInterface = find(i, annotation);
                if (fromInterface != null) return fromInterface;
            }
        }
        if (type.isInterface()) {
            A found = onElement(type, annotation, new HashSet<>());
            if (found != null) return found;
            for (Class<?> i : type.getInterfaces()) {
                A fromInterface = find(i, annotation);
                if (fromInterface != null) return fromInterface;
            }
        }
        return null;
    }

    public static <A extends Annotation> A find(Method method, Class<A> annotation) {
        A found = onElement(method, annotation, new HashSet<>());
        if (found != null) return found;
        Class<?> declaring = method.getDeclaringClass();
        for (Class<?> c = declaring.getSuperclass();
                c != null && c != Object.class;
                c = c.getSuperclass()) {
            found = onOverridden(c, method, annotation);
            if (found != null) return found;
        }
        for (Class<?> i : allInterfaces(declaring)) {
            found = onOverridden(i, method, annotation);
            if (found != null) return found;
        }
        return null;
    }

    private static <A extends Annotation> A onOverridden(
            Class<?> type, Method method, Class<A> annotation) {
        try {
            Method m = type.getDeclaredMethod(method.getName(), method.getParameterTypes());
            return onElement(m, annotation, new HashSet<>());
        } catch (NoSuchMethodException e) {
            return null;
        }
    }

    private static Set<Class<?>> allInterfaces(Class<?> type) {
        Set<Class<?>> out = new java.util.LinkedHashSet<>();
        for (Class<?> c = type; c != null; c = c.getSuperclass()) {
            for (Class<?> i : c.getInterfaces()) {
                out.add(i);
                out.addAll(allInterfaces(i));
            }
        }
        return out;
    }

    private static <A extends Annotation> A onElement(
            AnnotatedElement element, Class<A> annotation, Set<Class<?>> visited) {
        A direct = element.getDeclaredAnnotation(annotation);
        if (direct != null) return direct;
        for (Annotation a : element.getDeclaredAnnotations()) {
            Class<? extends Annotation> t = a.annotationType();
            if (t.getName().startsWith("java.lang.annotation") || !visited.add(t)) continue;
            A meta = onElement(t, annotation, visited);
            if (meta != null) return meta;
        }
        return null;
    }
}
