package stirling.software.saas.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import lombok.Data;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.supabase.SupabaseEndpoints;

/** Supabase configuration ({@code app.supabase.*}) for saas mode. */
@Slf4j
@Data
@Component
@Profile("saas")
@ConfigurationProperties(prefix = "app.supabase")
public class SupabaseConfigurationProperties {

    private static final String PRODUCTION_ISSUER =
            "https://rficokptxxxxtyzcvgmx.supabase.co/auth/v1";

    /** Supabase project issuer URL, e.g. {@code https://abcd1234.supabase.co/auth/v1}. */
    private String issuer;

    /** Optional expected JWT audience. Empty string disables aud validation. */
    private String expectedAud;

    /** Clock skew tolerance for JWT exp validation. */
    private long clockSkewSeconds = 120L;

    /** Edge Function URL for server→Supabase admin calls (optional). */
    private String edgeFunctionUrl;

    /** Edge Function shared secret for authenticated server→Supabase admin calls. */
    private String edgeFunctionSecret;

    /** Only production publishes SAML metadata on a different host from its JWT issuer. */
    public String samlBaseUrl() {
        String authUrl =
                PRODUCTION_ISSUER.equals(issuer)
                        ? SupabaseEndpoints.DEFAULT_URL + "/auth/v1"
                        : issuer;
        return authUrl + "/sso/saml";
    }

    /** True when JWT verification can run (issuer URL set so JWKS can be fetched). */
    public boolean isJwtConfigured() {
        return issuer != null && !issuer.isBlank();
    }

    /** True when server→Supabase Edge Function calls can run (URL + shared secret set). */
    public boolean isEdgeFunctionConfigured() {
        return edgeFunctionUrl != null
                && !edgeFunctionUrl.isBlank()
                && edgeFunctionSecret != null
                && !edgeFunctionSecret.isBlank();
    }
}
