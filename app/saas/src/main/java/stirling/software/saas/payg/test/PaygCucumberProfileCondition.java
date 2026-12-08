package stirling.software.saas.payg.test;

import stirling.software.common.annotations.AnnotatedTypeMetadata;
import stirling.software.common.annotations.Condition;
import stirling.software.common.annotations.ConditionContext;

/** Spring's {@code @Profile("payg-cucumber")}: off everywhere but the PAYG cucumber stack. */
public class PaygCucumberProfileCondition implements Condition {

    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        return context.getEnvironment().matchesProfiles("payg-cucumber");
    }
}
