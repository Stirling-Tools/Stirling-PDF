package stirling.software.saas.config;

import stirling.software.common.annotations.AnnotatedTypeMetadata;
import stirling.software.common.annotations.Condition;
import stirling.software.common.annotations.ConditionContext;

/** Spring's {@code @Profile({"dev", "staging"})}. */
public class DevOrStagingProfileCondition implements Condition {

    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        return context.getEnvironment().matchesProfiles("dev", "staging");
    }
}
