package stirling.software.common.annotations;

import java.lang.reflect.AnnotatedElement;

/** The annotated class or method a {@link Condition} is evaluated for. */
public record AnnotatedTypeMetadata(AnnotatedElement element) {

    public boolean isAnnotated(String annotationName) {
        for (var a : element.getAnnotations()) {
            if (a.annotationType().getName().equals(annotationName)) return true;
        }
        return false;
    }
}
