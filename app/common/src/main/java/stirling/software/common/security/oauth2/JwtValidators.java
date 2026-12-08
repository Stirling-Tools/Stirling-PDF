package stirling.software.common.security.oauth2;

import java.net.URL;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import stirling.software.common.security.Jwt;
import stirling.software.common.security.OAuth2Error;

/** Spring's default JWT checks: typ, exp/nbf with 60s skew, cnf thumbprint, optional issuer. */
public final class JwtValidators {

    private static final String RFC6750 = "https://tools.ietf.org/html/rfc6750#section-3.1";
    private static final Duration SKEW = Duration.ofSeconds(60);

    private JwtValidators() {}

    public static OAuth2TokenValidator<Jwt> createDefault() {
        return new DelegatingOAuth2TokenValidator<>(
                List.of(typeValidator(), timestampValidator(), thumbprintValidator()));
    }

    public static OAuth2TokenValidator<Jwt> createDefaultWithIssuer(String issuer) {
        return new DelegatingOAuth2TokenValidator<>(
                List.of(
                        typeValidator(),
                        timestampValidator(),
                        thumbprintValidator(),
                        issuerValidator(issuer)));
    }

    static OAuth2TokenValidator<Jwt> typeValidator() {
        return jwt -> {
            Object typ = jwt.getHeaders().get("typ");
            if (typ == null || typ.toString().isBlank() || "JWT".equalsIgnoreCase(typ.toString())) {
                return OAuth2TokenValidatorResult.success();
            }
            return OAuth2TokenValidatorResult.failure(
                    new OAuth2Error(
                            "invalid_token",
                            "the given typ value needs to be one of [JWT]",
                            RFC6750));
        };
    }

    public static OAuth2TokenValidator<Jwt> timestampValidator() {
        return jwt -> {
            Instant now = Instant.now();
            Instant exp = jwt.getExpiresAt();
            if (exp != null && now.minus(SKEW).isAfter(exp)) {
                return OAuth2TokenValidatorResult.failure(
                        new OAuth2Error("invalid_token", "Jwt expired at " + exp, RFC6750));
            }
            Instant nbf = jwt.getNotBefore();
            if (nbf != null && now.plus(SKEW).isBefore(nbf)) {
                return OAuth2TokenValidatorResult.failure(
                        new OAuth2Error("invalid_token", "Jwt used before " + nbf, RFC6750));
            }
            return OAuth2TokenValidatorResult.success();
        };
    }

    // No mTLS here, so a certificate-bound token can never be confirmed.
    static OAuth2TokenValidator<Jwt> thumbprintValidator() {
        return jwt -> {
            Map<String, Object> cnf = jwt.getClaimAsMap("cnf");
            if (cnf == null || cnf.get("x5t#S256") == null) {
                return OAuth2TokenValidatorResult.success();
            }
            return OAuth2TokenValidatorResult.failure(
                    new OAuth2Error(
                            "invalid_token",
                            "Unable to obtain X509Certificate from current request.",
                            RFC6750));
        };
    }

    public static OAuth2TokenValidator<Jwt> issuerValidator(String issuer) {
        return jwt -> {
            Object iss = jwt.getClaims().get("iss");
            String value =
                    iss instanceof URL url
                            ? url.toExternalForm()
                            : iss == null ? null : iss.toString();
            if (issuer.equals(value)) {
                return OAuth2TokenValidatorResult.success();
            }
            return OAuth2TokenValidatorResult.failure(
                    new OAuth2Error("invalid_token", "The iss claim is not valid", RFC6750));
        };
    }
}
