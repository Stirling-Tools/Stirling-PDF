package stirling.software.common.web.mvc;

import java.lang.annotation.Annotation;
import java.lang.reflect.Parameter;

/** One parameter of a {@link HandlerMethod}. */
public final class MethodParameter {
    private final Parameter parameter;
    private final int index;

    public MethodParameter(Parameter parameter, int index) {
        this.parameter = parameter;
        this.index = index;
    }

    public Parameter getParameter() {
        return parameter;
    }

    public int getParameterIndex() {
        return index;
    }

    public Class<?> getParameterType() {
        return parameter.getType();
    }

    public java.lang.reflect.Type getGenericParameterType() {
        return parameter.getParameterizedType();
    }

    public String getParameterName() {
        return parameter.isNamePresent() ? parameter.getName() : null;
    }

    public <A extends Annotation> A getParameterAnnotation(Class<A> type) {
        return parameter.getAnnotation(type);
    }

    public <A extends Annotation> boolean hasParameterAnnotation(Class<A> type) {
        return parameter.isAnnotationPresent(type);
    }
}
