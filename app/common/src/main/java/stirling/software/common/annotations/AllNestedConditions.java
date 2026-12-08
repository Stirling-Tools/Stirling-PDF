package stirling.software.common.annotations;

import io.quarkus.arc.properties.IfBuildProperty;
import io.quarkus.arc.properties.UnlessBuildProperty;

import stirling.software.common.configuration.Conditions;

/** Matches when every nested member class's conditions match, as Spring's AllNestedConditions. */
public abstract class AllNestedConditions implements Condition {

    public enum ConfigurationPhase {
        PARSE_CONFIGURATION,
        REGISTER_BEAN
    }

    protected AllNestedConditions(ConfigurationPhase phase) {}

    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        for (Class<?> member : getClass().getDeclaredClasses()) {
            if (!Conditions.matches(member.getAnnotation(ConditionalOnProperty.class)))
                return false;
            if (!buildProperty(context, member)) return false;
            Conditional nested = member.getAnnotation(Conditional.class);
            if (nested != null && !Conditions.matches(nested, member)) return false;
        }
        return true;
    }

    private static boolean buildProperty(ConditionContext context, Class<?> member) {
        IfBuildProperty ifp = member.getAnnotation(IfBuildProperty.class);
        if (ifp != null) {
            String v = context.getEnvironment().getProperty(ifp.name());
            if (v == null ? !ifp.enableIfMissing() : !v.equals(ifp.stringValue())) return false;
        }
        UnlessBuildProperty unless = member.getAnnotation(UnlessBuildProperty.class);
        if (unless != null) {
            String v = context.getEnvironment().getProperty(unless.name());
            if (v == null ? !unless.enableIfMissing() : v.equals(unless.stringValue()))
                return false;
        }
        return true;
    }
}
