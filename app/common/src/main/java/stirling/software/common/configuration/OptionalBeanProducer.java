package stirling.software.common.configuration;

import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.util.Optional;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.context.Dependent;
import jakarta.enterprise.inject.Any;
import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.Produces;
import jakarta.enterprise.inject.spi.InjectionPoint;

import stirling.software.common.annotations.OptionalBean;
import stirling.software.common.util.Beans;

/** Spring-style {@code Optional<T>} injection: empty when no active bean of {@code T} exists. */
@ApplicationScoped
public class OptionalBeanProducer {

    @Produces
    @Dependent
    @OptionalBean
    @SuppressWarnings("unchecked")
    <T> Optional<T> optionalBean(InjectionPoint injectionPoint, @Any Instance<Object> beans) {
        Type type = injectionPoint.getType();
        if (!(type instanceof ParameterizedType parameterized)) {
            return Optional.empty();
        }
        Type target = parameterized.getActualTypeArguments()[0];
        Instance<Object> candidates =
                (Instance<Object>) (Instance<?>) beans.select((Class<Object>) rawType(target));
        return Optional.ofNullable((T) Beans.getIfAvailable(candidates));
    }

    private static Class<?> rawType(Type type) {
        if (type instanceof Class<?> c) {
            return c;
        }
        if (type instanceof ParameterizedType p) {
            return (Class<?>) p.getRawType();
        }
        return Object.class;
    }
}
