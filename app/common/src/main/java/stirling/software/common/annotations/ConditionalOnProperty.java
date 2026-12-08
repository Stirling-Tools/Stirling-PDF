package stirling.software.common.annotations;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import jakarta.enterprise.util.Nonbinding;
import jakarta.interceptor.InterceptorBinding;

/**
 * Runtime switch evaluated by {@code Conditions}: while off, REST methods answer 404, scheduled and
 * observer methods are skipped, and {@code Beans} lookups treat the bean as absent.
 */
@Documented
@InterceptorBinding
@Retention(RetentionPolicy.RUNTIME)
@Target({ElementType.TYPE, ElementType.METHOD})
public @interface ConditionalOnProperty {

    @Nonbinding
    String[] value() default {};

    @Nonbinding
    String prefix() default "";

    @Nonbinding
    String[] name() default {};

    @Nonbinding
    String havingValue() default "";

    @Nonbinding
    boolean matchIfMissing() default false;
}
