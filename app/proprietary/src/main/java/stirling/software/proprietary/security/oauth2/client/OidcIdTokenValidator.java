package stirling.software.proprietary.security.oauth2.client;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import stirling.software.common.security.Jwt;
import stirling.software.common.security.OAuth2Error;
import stirling.software.common.security.oauth2.OAuth2TokenValidator;
import stirling.software.common.security.oauth2.OAuth2TokenValidatorResult;

/** Spring's {@code OidcIdTokenValidator}: OIDC Core 3.1.3.7 ID token checks. */
public final class OidcIdTokenValidator implements OAuth2TokenValidator<Jwt> {

    private static final String ERROR_URI =
            "https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation";
    private static final Duration CLOCK_SKEW = Duration.ofSeconds(60);

    private final ClientRegistration registration;
    private final Clock clock;

    public OidcIdTokenValidator(ClientRegistration registration) {
        this(registration, Clock.systemUTC());
    }

    OidcIdTokenValidator(ClientRegistration registration, Clock clock) {
        this.registration = registration;
        this.clock = clock;
    }

    @Override
    public OAuth2TokenValidatorResult validate(Jwt idToken) {
        Map<String, Object> invalid = new HashMap<>();
        for (String claim : List.of("iss", "sub", "aud", "exp", "iat")) {
            if (idToken.getClaims().get(claim) == null) {
                invalid.put(claim, null);
            }
        }
        if (!invalid.isEmpty()) {
            return OAuth2TokenValidatorResult.failure(error(invalid));
        }
        String metadataIssuer = registration.getProviderDetails().getIssuerUri();
        if (metadataIssuer != null && !metadataIssuer.equals(idToken.getClaimAsString("iss"))) {
            invalid.put("iss", idToken.getClaimAsString("iss"));
        }
        List<String> audience = idToken.getAudience();
        if (audience == null || !audience.contains(registration.getClientId())) {
            invalid.put("aud", audience);
        }
        String azp = idToken.getClaimAsString("azp");
        if ((audience != null && audience.size() > 1) || azp != null) {
            if (azp == null || !azp.equals(registration.getClientId())) {
                invalid.put("azp", azp);
            }
        }
        Instant now = Instant.now(clock);
        Instant expiresAt = idToken.getExpiresAt();
        if (expiresAt == null || !now.minus(CLOCK_SKEW).isBefore(expiresAt)) {
            invalid.put("exp", expiresAt);
        }
        Instant issuedAt = idToken.getIssuedAt();
        if (issuedAt == null || now.plus(CLOCK_SKEW).isBefore(issuedAt)) {
            invalid.put("iat", issuedAt);
        }
        return invalid.isEmpty()
                ? OAuth2TokenValidatorResult.success()
                : OAuth2TokenValidatorResult.failure(error(invalid));
    }

    private static OAuth2Error error(Map<String, Object> invalid) {
        return new OAuth2Error(
                "invalid_id_token", "The ID Token contains invalid claims: " + invalid, ERROR_URI);
    }
}
