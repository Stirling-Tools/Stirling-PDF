package stirling.software.saas.sso;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import lombok.Getter;
import lombok.Setter;

/** Server-only provider credentials and rollout control. */
@Component
@Profile("saas")
@ConfigurationProperties("app.company-sso")
@Getter
@Setter
public class CompanySsoProperties {
    private boolean enabled;
    private String serviceRoleKey = "";
}
