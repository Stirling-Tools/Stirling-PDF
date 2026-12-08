package stirling.software.proprietary.data;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** Associations a repository method fetches in the same statement (a JPA fetch graph). */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface EntityGraph {
    String value() default "";

    String[] attributePaths() default {};
}
