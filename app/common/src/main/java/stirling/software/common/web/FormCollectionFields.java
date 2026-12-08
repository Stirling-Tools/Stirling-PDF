package stirling.software.common.web;

import java.lang.reflect.AnnotatedElement;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.util.Collection;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.jboss.resteasy.reactive.RestForm;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.FormParam;

/**
 * Collection/array form field names of a resource method, bean params included; {@code splittable}
 * is the subset with scalar elements that a comma-separated value may fill.
 */
public record FormCollectionFields(Set<String> collections, Set<String> splittable) {

    private static final Map<Method, FormCollectionFields> CACHE = new ConcurrentHashMap<>();
    private static final int MAX_DEPTH = 4;

    public static FormCollectionFields of(Method method) {
        return CACHE.computeIfAbsent(method, FormCollectionFields::scan);
    }

    public boolean isEmpty() {
        return collections.isEmpty();
    }

    static FormCollectionFields scan(Method method) {
        Set<String> collections = new HashSet<>();
        Set<String> splittable = new HashSet<>();
        for (Parameter p : method.getParameters()) {
            String name = formName(p, p.isNamePresent() ? p.getName() : null);
            if (name != null) {
                add(name, p.getParameterizedType(), collections, splittable);
            } else if (p.isAnnotationPresent(BeanParam.class) || isCandidateBean(p.getType())) {
                scanBean(p.getType(), collections, splittable, 0);
            }
        }
        return new FormCollectionFields(Set.copyOf(collections), Set.copyOf(splittable));
    }

    private static void scanBean(
            Class<?> type, Set<String> collections, Set<String> splittable, int depth) {
        if (depth > MAX_DEPTH) {
            return;
        }
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) {
                String name = formName(f, f.getName());
                if (name != null) {
                    add(name, f.getGenericType(), collections, splittable);
                } else if (f.isAnnotationPresent(BeanParam.class)) {
                    scanBean(f.getType(), collections, splittable, depth + 1);
                }
            }
        }
    }

    private static String formName(AnnotatedElement element, String fallback) {
        RestForm restForm = element.getAnnotation(RestForm.class);
        if (restForm != null) {
            return restForm.value().isEmpty() ? fallback : restForm.value();
        }
        FormParam formParam = element.getAnnotation(FormParam.class);
        return formParam != null ? formParam.value() : null;
    }

    private static void add(
            String name, Type type, Set<String> collections, Set<String> splittable) {
        Class<?> element = elementType(type);
        if (element == null) {
            return;
        }
        collections.add(name);
        if (isScalar(element)) {
            splittable.add(name);
        }
    }

    /** Element class of an array or collection type; null when the type is neither. */
    static Class<?> elementType(Type type) {
        if (type instanceof Class<?> c) {
            if (c.isArray()) {
                return c == byte[].class ? null : c.getComponentType();
            }
            return Collection.class.isAssignableFrom(c) ? Object.class : null;
        }
        if (type instanceof ParameterizedType pt
                && pt.getRawType() instanceof Class<?> raw
                && Collection.class.isAssignableFrom(raw)) {
            Type[] args = pt.getActualTypeArguments();
            return args.length == 1 && args[0] instanceof Class<?> arg ? arg : Object.class;
        }
        return null;
    }

    static boolean isScalar(Class<?> type) {
        return type.isPrimitive()
                || type == String.class
                || type == Character.class
                || type == Boolean.class
                || type == UUID.class
                || Number.class.isAssignableFrom(type)
                || type.isEnum();
    }

    // Unannotated DTO parameters may still carry @RestForm fields
    private static boolean isCandidateBean(Class<?> type) {
        if (type.isPrimitive() || type.isArray() || type.isInterface()) {
            return false;
        }
        String name = type.getName();
        return !name.startsWith("java.") && !name.startsWith("jakarta.");
    }
}
