package stirling.software.saas.sso;

import java.net.URI;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import lombok.Getter;
import lombok.Setter;

/** Server-side company SSO configuration. */
@Component
@Profile("saas")
@ConfigurationProperties("app.company-sso")
@Getter
@Setter
public class CompanySsoProperties {
    private boolean enabled;
    private String serviceRoleKey = "";
    private URI publicOrigin;

    /**
     * Supabase's custom domain changes the public SAML endpoints independently of the JWT issuer.
     */
    public void setPublicOrigin(URI origin) {
        if (!"https".equalsIgnoreCase(origin.getScheme())
                || origin.getHost() == null
                || origin.getUserInfo() != null
                || origin.getQuery() != null
                || origin.getFragment() != null
                || !(origin.getPath().isEmpty() || origin.getPath().equals("/"))) {
            throw new IllegalArgumentException(
                    "app.company-sso.public-origin must be an HTTPS origin");
        }
        this.publicOrigin = origin;
    }
}
