package stirling.software.common.annotations;

import stirling.software.common.configuration.Environment;

/** What a {@link Condition} can see: the configuration. */
public interface ConditionContext {

    Environment getEnvironment();
}
