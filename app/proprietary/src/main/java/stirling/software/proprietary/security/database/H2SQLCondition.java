package stirling.software.proprietary.security.database;

import java.util.Arrays;

import stirling.software.common.annotations.AnnotatedTypeMetadata;
import stirling.software.common.annotations.Condition;
import stirling.software.common.annotations.ConditionContext;
import stirling.software.proprietary.data.support.ActivePersistenceUnit;
import stirling.software.proprietary.data.support.DatabaseConfigSource;

/** Returns {@code true} when the active deployment is genuinely on H2. */
public class H2SQLCondition implements Condition {

    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        var env = context.getEnvironment();

        if (Arrays.asList(env.getActiveProfiles()).contains("saas")) {
            return false;
        }

        // DatabaseConfigSource resolves the active unit from system.datasource.* and overrides.
        return DatabaseConfigSource.H2.equals(
                env.getProperty(ActivePersistenceUnit.UNIT_PROPERTY, DatabaseConfigSource.H2));
    }
}
