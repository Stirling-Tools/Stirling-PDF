package stirling.software.proprietary.serverregistration;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import lombok.Getter;
import lombok.Setter;

/**
 * Reporting cadence. Every Server-licensed install reports, so there is no switch; reporting never
 * enables migration or Team billing.
 */
@Getter
@Setter
@Component
@ConfigurationProperties(prefix = "stirling.server-registration")
public class ServerRegistrationProperties {
    private Duration syncInterval = Duration.ofHours(24);
}
