package stirling.software.common.web;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Parameter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.spi.Bean;
import jakarta.enterprise.inject.spi.BeanManager;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.HttpMethod;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;

import stirling.software.common.configuration.Conditions;

/**
 * Every JAX-RS resource method in the application, read by reflection off the CDI beans. Stands in
 * for Spring's {@code RequestMappingHandlerMapping.getHandlerMethods()}.
 */
@ApplicationScoped
public class EndpointRegistry {

    /** One resource method; {@code path} is the full template with a leading slash. */
    public record Endpoint(
            Set<String> httpMethods,
            String path,
            Set<String> consumes,
            Set<String> produces,
            Class<?> resourceClass,
            Method method) {

        public <A extends Annotation> A getMethodAnnotation(Class<A> type) {
            A onMethod = method.getAnnotation(type);
            return onMethod != null ? onMethod : resourceClass.getAnnotation(type);
        }

        /** Whether a parameter is bound from the request body (Spring's {@code @RequestBody}). */
        public boolean hasBodyParameter() {
            return Arrays.stream(method.getParameters())
                    .anyMatch(EndpointRegistry::isBodyParameter);
        }
    }

    @Inject BeanManager beanManager;

    private volatile List<Endpoint> endpoints;

    public List<Endpoint> getEndpoints() {
        List<Endpoint> local = endpoints;
        if (local == null) {
            Set<Class<?>> classes = new LinkedHashSet<>();
            for (Bean<?> bean :
                    beanManager.getBeans(
                            Object.class, jakarta.enterprise.inject.Any.Literal.INSTANCE)) {
                Class<?> type = bean.getBeanClass();
                if (type.isAnnotationPresent(Path.class) && Conditions.isActive(type)) {
                    classes.add(type);
                }
            }
            local = scan(classes);
            endpoints = local;
        }
        return local;
    }

    /** Reads the resource methods of the given classes; usable without CDI. */
    public static List<Endpoint> scan(Collection<Class<?>> resourceClasses) {
        List<Endpoint> out = new ArrayList<>();
        for (Class<?> type : resourceClasses) {
            String base = pathOf(type.getAnnotation(Path.class));
            for (Method method : allMethods(type)) {
                Set<String> verbs = new LinkedHashSet<>();
                for (Annotation a : method.getAnnotations()) {
                    HttpMethod verb = a.annotationType().getAnnotation(HttpMethod.class);
                    if (verb != null) {
                        verbs.add(verb.value());
                    }
                }
                if (verbs.isEmpty() || !Conditions.isActive(method)) {
                    continue;
                }
                String path = join(base, pathOf(method.getAnnotation(Path.class)));
                out.add(
                        new Endpoint(
                                Set.copyOf(verbs),
                                path,
                                mediaTypes(
                                        method.getAnnotation(Consumes.class),
                                        type.getAnnotation(Consumes.class)),
                                mediaTypes(
                                        method.getAnnotation(Produces.class),
                                        type.getAnnotation(Produces.class)),
                                type,
                                method));
            }
        }
        return List.copyOf(out);
    }

    private static List<Method> allMethods(Class<?> type) {
        List<Method> methods = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Method m : c.getDeclaredMethods()) {
                if (m.isSynthetic() || m.isBridge() || Modifier.isStatic(m.getModifiers())) {
                    continue;
                }
                if (seen.add(m.getName() + Arrays.toString(m.getParameterTypes()))) {
                    methods.add(m);
                }
            }
        }
        return methods;
    }

    private static Set<String> mediaTypes(Annotation onMethod, Annotation onClass) {
        String[] values = null;
        if (onMethod instanceof Consumes c) values = c.value();
        else if (onMethod instanceof Produces p) values = p.value();
        else if (onClass instanceof Consumes c) values = c.value();
        else if (onClass instanceof Produces p) values = p.value();
        if (values == null) {
            return Set.of();
        }
        Set<String> out = new LinkedHashSet<>();
        for (String v : values) {
            for (String part : v.split(",")) {
                if (!part.isBlank()) out.add(part.trim());
            }
        }
        return Set.copyOf(out);
    }

    private static String pathOf(Path path) {
        return path == null ? "" : path.value();
    }

    static String join(String base, String sub) {
        String a = base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
        String b = sub.isEmpty() || sub.equals("/") ? "" : (sub.startsWith("/") ? sub : "/" + sub);
        String joined = a + b;
        if (!joined.startsWith("/")) joined = "/" + joined;
        return joined.length() > 1 && joined.endsWith("/")
                ? joined.substring(0, joined.length() - 1)
                : joined;
    }

    /** No JAX-RS or RESTEasy binding annotation means the entity body. */
    public static boolean isBodyParameter(Parameter parameter) {
        for (Annotation a : parameter.getAnnotations()) {
            String pkg = a.annotationType().getPackageName();
            if (pkg.startsWith("jakarta.ws.rs") || pkg.startsWith("org.jboss.resteasy.reactive")) {
                return false;
            }
        }
        Class<?> type = parameter.getType();
        String name = type.getName();
        return !(name.startsWith("jakarta.servlet.")
                || name.startsWith("jakarta.ws.rs.")
                || name.startsWith("io.vertx.")
                || name.startsWith("org.jboss.resteasy.reactive."));
    }
}
