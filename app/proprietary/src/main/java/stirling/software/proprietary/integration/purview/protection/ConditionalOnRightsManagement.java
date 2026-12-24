package stirling.software.proprietary.integration.purview.protection;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;

import stirling.software.common.model.ApplicationProperties.Premium.ProFeatures.Microsoft;
import stirling.software.common.util.RightsManagementSupport;

/** Creates the bean only where Purview protection is on and can run; others never construct it. */
@Documented
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@Conditional(ConditionalOnRightsManagement.OnUsableRightsManagement.class)
public @interface ConditionalOnRightsManagement {

    class OnUsableRightsManagement implements Condition {

        private static final String MICROSOFT = "premium.pro-features.microsoft.";
        private static final String RIGHTS = MICROSOFT + "rights-management.";

        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            Environment environment = context.getEnvironment();
            // Both switches first, so a server without them never looks for the helper.
            return on(environment, MICROSOFT + "enabled")
                    && on(environment, RIGHTS + "enabled")
                    && RightsManagementSupport.problem(
                                    environment,
                                    environment.getProperty(
                                            RIGHTS + "helper-path",
                                            new Microsoft.RightsManagement().getHelperPath()))
                            .isEmpty();
        }

        private static boolean on(Environment environment, String property) {
            return "true".equalsIgnoreCase(environment.getProperty(property));
        }
    }
}
