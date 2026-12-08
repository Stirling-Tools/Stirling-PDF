package stirling.software.proprietary.data;

import java.lang.annotation.ElementType;
import java.lang.annotation.Inherited;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import jakarta.interceptor.InterceptorBinding;

/**
 * Spring's {@code @Transactional(readOnly = true)}: a transaction this method starts never flushes,
 * so changes to managed entities are not written. Joining an outer transaction changes nothing, as
 * in Spring.
 */
@Inherited
@InterceptorBinding
@Retention(RetentionPolicy.RUNTIME)
@Target({ElementType.METHOD, ElementType.TYPE})
public @interface ReadOnlyTransactional {}
