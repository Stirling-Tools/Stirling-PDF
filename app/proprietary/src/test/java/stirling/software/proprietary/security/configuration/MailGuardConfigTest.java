package stirling.software.proprietary.security.configuration;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.core.env.Environment;

class MailGuardConfigTest {

    private static MailGuardConfig guardWithMailEnabled(boolean enabled) {
        Environment environment = mock(Environment.class);
        when(environment.getProperty("mail.enabled", Boolean.class, false)).thenReturn(enabled);
        return new MailGuardConfig(environment);
    }

    @Test
    void mailDisabled_neverThrows() {
        assertDoesNotThrow(() -> guardWithMailEnabled(false).validateMailStackPresent());
    }

    @Test
    void mailEnabled_withMailStackPresent_passes() {
        // spring-boot-mail is on the test classpath, exercising the present branch; the
        // absent-jar branch mirrors DatabaseConfig's tested guard shape.
        assertDoesNotThrow(() -> guardWithMailEnabled(true).validateMailStackPresent());
    }
}
