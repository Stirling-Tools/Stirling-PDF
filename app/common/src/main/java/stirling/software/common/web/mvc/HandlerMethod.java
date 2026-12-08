package stirling.software.common.web.mvc;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;

import stirling.software.common.util.Annotations;

/** The resource class and method a request was routed to. */
public class HandlerMethod {
    private final Class<?> beanType;
    private final Method method;

    public HandlerMethod(Class<?> beanType, Method method) {
        this.beanType = beanType;
        this.method = method;
    }

    public Class<?> getBeanType() {
        return beanType;
    }

    public Method getMethod() {
        return method;
    }

    public MethodParameter[] getMethodParameters() {
        Parameter[] ps = method.getParameters();
        MethodParameter[] out = new MethodParameter[ps.length];
        for (int i = 0; i < ps.length; i++) {
            out[i] = new MethodParameter(ps[i], i);
        }
        return out;
    }

    public <A extends Annotation> A getMethodAnnotation(Class<A> type) {
        return Annotations.find(method, type);
    }

    public <A extends Annotation> boolean hasMethodAnnotation(Class<A> type) {
        return getMethodAnnotation(type) != null;
    }

    public String getShortLogMessage() {
        return beanType.getName()
                + "#"
                + method.getName()
                + "["
                + method.getParameterCount()
                + " args]";
    }

    @Override
    public String toString() {
        return beanType.getName() + "#" + method.getName();
    }
}
