package stirling.software.common.annotations;

import java.lang.annotation.ElementType;
import java.lang.annotation.Inherited;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import jakarta.interceptor.InterceptorBinding;

/**
 * Stamped on every JAX-RS resource class so interceptors can wrap all endpoint calls, as Spring AOP
 * pointcuts on the mapping annotations did. Non-endpoint methods must be skipped by them.
 */
@Inherited
@InterceptorBinding
@Target({ElementType.TYPE, ElementType.METHOD})
@Retention(RetentionPolicy.RUNTIME)
public @interface HttpEndpoint {}
