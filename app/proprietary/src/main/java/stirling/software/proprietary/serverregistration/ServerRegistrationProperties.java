package stirling.software.proprietary.serverregistration;

import java.time.Duration;

import jakarta.enterprise.context.ApplicationScoped;

import lombok.Getter;
import lombok.Setter;

import stirling.software.common.annotations.ConfigurationProperties;

/** Independent rollout switch; enabling reporting never enables migration or Team billing. */
@Getter
@Setter
@ApplicationScoped
@ConfigurationProperties(prefix = "stirling.server-registration")
public class ServerRegistrationProperties {
    private boolean enabled = false;
    private Duration syncInterval = Duration.ofHours(24);
}
