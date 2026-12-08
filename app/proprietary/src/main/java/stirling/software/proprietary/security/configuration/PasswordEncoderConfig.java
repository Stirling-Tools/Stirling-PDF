package stirling.software.proprietary.security.configuration;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;

import stirling.software.common.security.BCryptPasswordEncoder;
import stirling.software.common.security.PasswordEncoder;

/** Standalone {@link PasswordEncoder} bean. */
@ApplicationScoped
public class PasswordEncoderConfig {

    @Produces
    @Singleton
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }
}
