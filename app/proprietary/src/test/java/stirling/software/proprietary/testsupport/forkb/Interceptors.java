package stirling.software.proprietary.testsupport.forkb;

import java.lang.annotation.Annotation;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.mockito.Mockito;

import jakarta.annotation.Priority;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.InterceptorBinding;
import jakarta.interceptor.InvocationContext;

import stirling.software.common.security.PreAuthorizeInterceptor;

/**
 * Applies CDI {@code @AroundInvoke} interceptors to a plain object the way ArC would: ordered by
 * {@code @Priority}, each only where its binding annotation sits on the method or class.
 */
public final class Interceptors {

    private Interceptors() {}

    /** A Mockito-backed subclass of {@code type} whose calls run through the interceptors. */
    public static <T> T proxy(Class<T> type, T target, Object... interceptors) {
        return Mockito.mock(
                type,
                invocation ->
                        invoke(
                                target,
                                invocation.getMethod(),
                                invocation.getArguments(),
                                interceptors));
    }

    public static Object invoke(Object target, Method method, Object[] args, Object... interceptors)
            throws Exception {
        List<Object> chain = new ArrayList<>();
        for (Object interceptor : interceptors) {
            if (binds(interceptor, target.getClass(), method)) {
                chain.add(interceptor);
            }
        }
        chain.sort(Comparator.comparingInt(Interceptors::priority));
        return new Context(target, method, args, chain, 0).proceed();
    }

    /** A {@link PreAuthorizeInterceptor} resolving {@code @name} beans from {@code beans}. */
    public static PreAuthorizeInterceptor preAuthorize(Map<String, Object> beans) {
        PreAuthorizeInterceptor interceptor = new PreAuthorizeInterceptor();
        try {
            java.lang.reflect.Field f =
                    PreAuthorizeInterceptor.class.getDeclaredField("beansByName");
            f.setAccessible(true);
            @SuppressWarnings("unchecked")
            Map<String, Object> map = (Map<String, Object>) f.get(interceptor);
            map.putAll(beans);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
        return interceptor;
    }

    public static PreAuthorizeInterceptor preAuthorize() {
        return preAuthorize(Map.of());
    }

    private static Method aroundInvoke(Class<?> type) {
        for (Class<?> c = type; c != null; c = c.getSuperclass()) {
            for (Method m : c.getDeclaredMethods()) {
                if (m.isAnnotationPresent(AroundInvoke.class)) {
                    return m;
                }
            }
        }
        throw new IllegalArgumentException("No @AroundInvoke on " + type);
    }

    private static int priority(Object interceptor) {
        Priority p = interceptor.getClass().getAnnotation(Priority.class);
        return p == null ? Integer.MAX_VALUE : p.value();
    }

    /** Lets a test interceptor decide where it applies instead of using binding annotations. */
    public interface Bound {
        boolean appliesTo(Class<?> targetClass, Method method);
    }

    private static boolean binds(Object instance, Class<?> targetClass, Method method) {
        if (instance instanceof Bound bound) {
            return bound.appliesTo(targetClass, method);
        }
        Class<?> interceptor = instance.getClass();
        for (Annotation binding : interceptor.getAnnotations()) {
            if (!binding.annotationType().isAnnotationPresent(InterceptorBinding.class)) {
                continue;
            }
            Class<? extends Annotation> type = binding.annotationType();
            if (method.isAnnotationPresent(type) || hasOnClass(targetClass, type)) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasOnClass(Class<?> c, Class<? extends Annotation> type) {
        for (Class<?> k = c; k != null; k = k.getSuperclass()) {
            if (k.isAnnotationPresent(type)) {
                return true;
            }
        }
        return false;
    }

    private static final class Context implements InvocationContext {
        private final Object target;
        private final Method method;
        private Object[] args;
        private final List<Object> chain;
        private final int index;
        private final Map<String, Object> data = new HashMap<>();

        Context(Object target, Method method, Object[] args, List<Object> chain, int index) {
            this.target = target;
            this.method = method;
            this.args = args == null ? new Object[0] : args;
            this.chain = chain;
            this.index = index;
        }

        @Override
        public Object getTarget() {
            return target;
        }

        @Override
        public Object getTimer() {
            return null;
        }

        @Override
        public Method getMethod() {
            return method;
        }

        @Override
        public Constructor<?> getConstructor() {
            return null;
        }

        @Override
        public Object[] getParameters() {
            return args;
        }

        @Override
        public void setParameters(Object[] params) {
            this.args = params;
        }

        @Override
        public Map<String, Object> getContextData() {
            return data;
        }

        @Override
        public Object proceed() throws Exception {
            if (index < chain.size()) {
                Object interceptor = chain.get(index);
                Method around = aroundInvoke(interceptor.getClass());
                return call(
                        around, interceptor, new Context(target, method, args, chain, index + 1));
            }
            return call(method, target, args);
        }

        private static Object call(Method m, Object on, Object... a) throws Exception {
            try {
                m.setAccessible(true);
                return m.invoke(on, a);
            } catch (InvocationTargetException e) {
                if (e.getCause() instanceof Exception ex) {
                    throw ex;
                }
                throw (Error) e.getCause();
            }
        }
    }
}
