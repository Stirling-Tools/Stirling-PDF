package stirling.software.proprietary.testsupport.jpa;

import java.lang.annotation.ElementType;
import java.lang.annotation.Inherited;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import org.junit.jupiter.api.extension.ExtendWith;

/**
 * Plain-JUnit replacement for Spring's {@code @DataJpaTest}: Hibernate on an in-memory H2 under
 * Narayana JTA, field injection of repositories/services, and a rolled-back transaction per test.
 */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@Inherited
@ExtendWith(JpaTestExtension.class)
public @interface JpaTest {

    /**
     * {@code key=value} pairs: hibernate.* go to the persistence unit, the rest to config lookups.
     */
    String[] properties() default {};

    /** Implementations to use for interface-typed injection points. */
    Class<?>[] beans() default {};

    /** Beans whose {@code @Observes} methods receive events fired on the injected Event. */
    Class<?>[] observers() default {};
}
