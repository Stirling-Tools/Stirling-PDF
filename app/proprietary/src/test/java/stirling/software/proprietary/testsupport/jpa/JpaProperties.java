package stirling.software.proprietary.testsupport.jpa;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Static no-arg method returning {@code Map<String, String>} of extra properties, read when the
 * context is built (after other beforeAll hooks, e.g. Testcontainers). Replaces
 * {@code @DynamicPropertySource}; spring.datasource.url/username/password select the database.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface JpaProperties {}
