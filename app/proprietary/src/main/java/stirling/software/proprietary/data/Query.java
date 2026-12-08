package stirling.software.proprietary.data;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** JPQL (or native SQL) a repository method runs instead of a derived query. */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface Query {
    String value() default "";

    String countQuery() default "";

    boolean nativeQuery() default false;
}
