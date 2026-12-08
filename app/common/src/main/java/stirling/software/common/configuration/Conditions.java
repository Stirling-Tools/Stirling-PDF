package stirling.software.common.configuration;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.eclipse.microprofile.config.ConfigProvider;

import stirling.software.common.annotations.AnnotatedTypeMetadata;
import stirling.software.common.annotations.Condition;
import stirling.software.common.annotations.ConditionContext;
import stirling.software.common.annotations.Conditional;
import stirling.software.common.annotations.ConditionalOnClass;
import stirling.software.common.annotations.ConditionalOnProperty;

/** Evaluates {@link ConditionalOnProperty} and {@link Conditional} against the running config. */
public final class Conditions {

    private static final Map<Object, Boolean> CACHE = new ConcurrentHashMap<>();
    private static volatile RelaxedConfigBinder binder;

    private Conditions() {}

    public static boolean isActive(Class<?> type) {
        Class<?> c = type;
        while (c != null
                && c.getName().contains("_")
                && (c.getName().endsWith("_Subclass") || c.getName().endsWith("_ClientProxy"))) {
            c = c.getSuperclass();
        }
        Class<?> target = c == null ? type : c;
        return CACHE.computeIfAbsent(target, t -> evaluate((Class<?>) t));
    }

    public static boolean isActive(java.lang.reflect.Method method) {
        return CACHE.computeIfAbsent(method, m -> evaluate((java.lang.reflect.Method) m));
    }

    private static boolean evaluate(java.lang.reflect.AnnotatedElement element) {
        return matches(find(element, ConditionalOnProperty.class))
                && matches(find(element, Conditional.class), element)
                && classesPresent(find(element, ConditionalOnClass.class));
    }

    /** Direct or meta-annotation, e.g. a composed {@code @ConditionalOnValkeyBackplane}. */
    private static <A extends java.lang.annotation.Annotation> A find(
            java.lang.reflect.AnnotatedElement element, Class<A> type) {
        if (element instanceof Class<?> c) {
            return stirling.software.common.util.Annotations.find(c, type);
        }
        if (element instanceof java.lang.reflect.Method m) {
            A direct = m.getAnnotation(type);
            if (direct != null) return direct;
            for (var a : m.getAnnotations()) {
                A meta = a.annotationType().getAnnotation(type);
                if (meta != null) return meta;
            }
            return null;
        }
        return element.getAnnotation(type);
    }

    private static boolean classesPresent(ConditionalOnClass condition) {
        if (condition == null) {
            return true;
        }
        for (String name : condition.name()) {
            try {
                Class.forName(name, false, Thread.currentThread().getContextClassLoader());
            } catch (ClassNotFoundException | LinkageError e) {
                return false;
            }
        }
        return true;
    }

    public static boolean matches(
            Conditional conditional, java.lang.reflect.AnnotatedElement element) {
        if (conditional == null) {
            return true;
        }
        Environment env = new Environment();
        ConditionContext context = () -> env;
        for (Class<? extends Condition> type : conditional.value()) {
            try {
                var ctor = type.getDeclaredConstructor();
                ctor.setAccessible(true);
                if (!ctor.newInstance().matches(context, new AnnotatedTypeMetadata(element))) {
                    return false;
                }
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException("Cannot evaluate condition " + type.getName(), e);
            }
        }
        return true;
    }

    public static boolean matches(ConditionalOnProperty condition) {
        if (condition == null) {
            return true;
        }
        String[] names = condition.name().length > 0 ? condition.name() : condition.value();
        String prefix = condition.prefix().isEmpty() ? "" : condition.prefix() + ".";
        for (String name : names) {
            String value = lookup(prefix + name);
            if (value == null) {
                if (!condition.matchIfMissing()) {
                    return false;
                }
                continue;
            }
            String expected = condition.havingValue();
            boolean ok =
                    expected.isEmpty()
                            ? !"false".equalsIgnoreCase(value.trim())
                            : expected.equalsIgnoreCase(value.trim());
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    static String lookup(String key) {
        RelaxedConfigBinder b = binder;
        if (b == null) {
            b = new RelaxedConfigBinder(ConfigProvider.getConfig());
            binder = b;
        }
        String v = b.lookup(key);
        return v != null ? v : System.getProperty(key);
    }

    /** Drops cached results, e.g. after settings are reloaded in tests. */
    public static void reset() {
        CACHE.clear();
        binder = null;
    }
}
