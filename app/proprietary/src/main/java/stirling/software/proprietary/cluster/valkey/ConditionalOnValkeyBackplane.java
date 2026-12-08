package stirling.software.proprietary.cluster.valkey;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import jakarta.interceptor.InterceptorBinding;

import stirling.software.common.annotations.AnnotatedTypeMetadata;
import stirling.software.common.annotations.Condition;
import stirling.software.common.annotations.ConditionContext;
import stirling.software.common.annotations.Conditional;

/**
 * Both checks are required: enabled alone may still select the in-process backplane, which must not
 * load Valkey beans.
 */
@Target({ElementType.TYPE, ElementType.METHOD})
@Retention(RetentionPolicy.RUNTIME)
@InterceptorBinding
@Conditional(ConditionalOnValkeyBackplane.ValkeyBackplaneCondition.class)
public @interface ConditionalOnValkeyBackplane {

    /** {@code cluster.enabled=true} and {@code cluster.backplane=valkey}. */
    class ValkeyBackplaneCondition implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return isValkey(context.getEnvironment());
        }

        public static boolean isValkey(stirling.software.common.configuration.Environment env) {
            return "true".equalsIgnoreCase(env.getProperty("cluster.enabled", "false").trim())
                    && "valkey".equals(env.getProperty("cluster.backplane", "inprocess").trim());
        }
    }
}
