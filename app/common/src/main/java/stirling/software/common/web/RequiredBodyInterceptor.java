package stirling.software.common.web;

import java.io.IOException;
import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.util.function.Supplier;

import org.jboss.resteasy.reactive.server.core.CurrentRequestManager;
import org.jboss.resteasy.reactive.server.core.ResteasyReactiveRequestContext;

import jakarta.ws.rs.ext.Provider;
import jakarta.ws.rs.ext.ReaderInterceptor;
import jakarta.ws.rs.ext.ReaderInterceptorContext;

import stirling.software.common.web.error.HttpMessageNotReadableException;

/**
 * An empty request body is a 400, as Spring's {@code @RequestBody} required it; the JSON reader
 * would otherwise hand the endpoint null. Opt out with {@link OptionalBody}.
 */
@Provider
public class RequiredBodyInterceptor implements ReaderInterceptor {

    private final Supplier<Method> target;

    public RequiredBodyInterceptor() {
        this(RequiredBodyInterceptor::currentMethod);
    }

    RequiredBodyInterceptor(Supplier<Method> target) {
        this.target = target;
    }

    @Override
    public Object aroundReadFrom(ReaderInterceptorContext context) throws IOException {
        Object body = context.proceed();
        if (body == null && !optional(context.getAnnotations(), target.get())) {
            throw new HttpMessageNotReadableException("Required request body is missing", null);
        }
        return body;
    }

    // Unknown target: keep JAX-RS's null rather than guess
    static boolean optional(Annotation[] parameterAnnotations, Method method) {
        if (parameterAnnotations != null) {
            for (Annotation annotation : parameterAnnotations) {
                if (annotation.annotationType() == OptionalBody.class) {
                    return true;
                }
            }
        }
        return method == null || method.isAnnotationPresent(OptionalBody.class);
    }

    private static Method currentMethod() {
        try {
            ResteasyReactiveRequestContext context = CurrentRequestManager.get();
            if (context == null || context.getTarget() == null) {
                return null;
            }
            return context.getTarget().getLazyMethod().getMethod();
        } catch (RuntimeException e) {
            return null;
        }
    }
}
