package stirling.software.proprietary.testsupport.jpa;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** Field is replaced by a Mockito mock registered as the bean of its type (like @MockitoBean). */
@Target(ElementType.FIELD)
@Retention(RetentionPolicy.RUNTIME)
public @interface MockBean {}
