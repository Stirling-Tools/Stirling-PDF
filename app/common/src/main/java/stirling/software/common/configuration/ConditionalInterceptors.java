package stirling.software.common.configuration;

import java.lang.reflect.Method;
import java.lang.reflect.Parameter;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.Priority;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.event.ObservesAsync;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;
import jakarta.ws.rs.HttpMethod;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.Path;

import stirling.software.common.annotations.Conditional;
import stirling.software.common.annotations.ConditionalOnClass;
import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.util.Annotations;

/**
 * Makes an inactive conditional bean inert: no init callbacks, scheduled or observer runs, and 404
 * for its REST methods. Other calls go through, as the bean was injected directly.
 */
public final class ConditionalInterceptors {

    private ConditionalInterceptors() {}

    static boolean active(InvocationContext ctx) {
        Class<?> type = Annotations.userClass(ctx.getTarget().getClass());
        Method method = ctx.getMethod();
        return Conditions.isActive(type) && (method == null || Conditions.isActive(method));
    }

    static Object guard(InvocationContext ctx) throws Exception {
        if (active(ctx)) {
            return ctx.proceed();
        }
        Method method = ctx.getMethod();
        if (isRest(method)) {
            throw new NotFoundException();
        }
        if (isCallback(method)) {
            return null;
        }
        return ctx.proceed();
    }

    static Object init(InvocationContext ctx) throws Exception {
        Class<?> type = Annotations.userClass(ctx.getTarget().getClass());
        return Conditions.isActive(type) ? ctx.proceed() : null;
    }

    private static boolean isRest(Method method) {
        if (method.isAnnotationPresent(Path.class)) return true;
        for (var a : method.getAnnotations()) {
            if (a.annotationType().isAnnotationPresent(HttpMethod.class)) return true;
        }
        return false;
    }

    private static boolean isCallback(Method method) {
        for (var a : method.getAnnotations()) {
            String n = a.annotationType().getName();
            if (n.equals("io.quarkus.scheduler.Scheduled")
                    || n.equals("io.quarkus.scheduler.Scheduled$Schedules")) {
                return true;
            }
        }
        for (Parameter p : method.getParameters()) {
            if (p.isAnnotationPresent(Observes.class) || p.isAnnotationPresent(ObservesAsync.class))
                return true;
        }
        return false;
    }

    /** Binding for {@link ConditionalOnProperty}. */
    @ConditionalOnProperty
    @Interceptor
    @Priority(Interceptor.Priority.PLATFORM_BEFORE + 10)
    public static class OnProperty {
        @AroundInvoke
        Object around(InvocationContext ctx) throws Exception {
            return guard(ctx);
        }

        @PostConstruct
        Object postConstruct(InvocationContext ctx) throws Exception {
            return init(ctx);
        }
    }

    /** Binding for {@link Conditional}. */
    @Conditional({})
    @Interceptor
    @Priority(Interceptor.Priority.PLATFORM_BEFORE + 10)
    public static class OnCondition {
        @AroundInvoke
        Object around(InvocationContext ctx) throws Exception {
            return guard(ctx);
        }

        @PostConstruct
        Object postConstruct(InvocationContext ctx) throws Exception {
            return init(ctx);
        }
    }

    /** Binding for {@link ConditionalOnClass}. */
    @ConditionalOnClass
    @Interceptor
    @Priority(Interceptor.Priority.PLATFORM_BEFORE + 10)
    public static class OnClass {
        @AroundInvoke
        Object around(InvocationContext ctx) throws Exception {
            return guard(ctx);
        }

        @PostConstruct
        Object postConstruct(InvocationContext ctx) throws Exception {
            return init(ctx);
        }
    }
}
