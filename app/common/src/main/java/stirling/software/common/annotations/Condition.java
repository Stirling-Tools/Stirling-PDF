package stirling.software.common.annotations;

/** Runtime predicate for {@link Conditional}. Implementations need a public no-arg constructor. */
@FunctionalInterface
public interface Condition {

    boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata);
}
