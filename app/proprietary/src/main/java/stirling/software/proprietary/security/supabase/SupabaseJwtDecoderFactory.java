package stirling.software.proprietary.security.supabase;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.security.JwtDecoder;
import stirling.software.proprietary.security.resource.NimbusJwtDecoder;

/**
 * Produces a {@link JwtDecoder} bean for the proprietary Supabase login path. Only registered when
 * {@code security.supabase.user-login.enabled=true}.
 */
@Slf4j
@ApplicationScoped
@ConditionalOnProperty(
        prefix = "security.supabase.user-login",
        name = "enabled",
        havingValue = "true")
@RequiredArgsConstructor
public class SupabaseJwtDecoderFactory {

    private final SupabaseUserLoginProperties properties;

    @Produces
    @Singleton
    public JwtDecoder supabaseUserLoginJwtDecoder() {
        if (!properties.isJwtConfigured()) {
            log.warn(
                    "security.supabase.user-login.enabled=true but issuer URL is not set;"
                            + " producing a fail-closed JwtDecoder that rejects every token."
                            + " Set security.supabase.user-login.issuer to enable real verification.");
            return token -> {
                throw new stirling.software.common.security.JwtException(
                        "Supabase user-login issuer not configured");
            };
        }
        String jwks = properties.getIssuer() + "/.well-known/jwks.json";
        log.info("Configuring proprietary-mode Supabase JwtDecoder with JWKS: {}", jwks);
        return NimbusJwtDecoder.withJwkSetUri(jwks).build();
    }
}
