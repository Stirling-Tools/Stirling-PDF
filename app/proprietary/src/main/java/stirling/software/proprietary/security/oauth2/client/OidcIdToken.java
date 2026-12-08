package stirling.software.proprietary.security.oauth2.client;

import java.io.Serializable;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A validated OIDC ID token and its claims. */
public class OidcIdToken implements ClaimAccessor, Serializable {

    private final String tokenValue;
    private final Instant issuedAt;
    private final Instant expiresAt;
    private final Map<String, Object> claims;

    public OidcIdToken(
            String tokenValue, Instant issuedAt, Instant expiresAt, Map<String, Object> claims) {
        if (tokenValue == null || tokenValue.isEmpty()) {
            throw new IllegalArgumentException("tokenValue cannot be empty");
        }
        if (claims == null || claims.isEmpty()) {
            throw new IllegalArgumentException("claims cannot be empty");
        }
        this.tokenValue = tokenValue;
        this.issuedAt = issuedAt;
        this.expiresAt = expiresAt;
        this.claims = Collections.unmodifiableMap(new LinkedHashMap<>(claims));
    }

    public String getTokenValue() {
        return tokenValue;
    }

    public Instant getIssuedAt() {
        return issuedAt;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    @Override
    public Map<String, Object> getClaims() {
        return claims;
    }

    public String getSubject() {
        return getClaimAsString("sub");
    }

    public String getIssuer() {
        return getClaimAsString("iss");
    }

    public List<String> getAudience() {
        return getClaimAsStringList("aud");
    }

    public String getNonce() {
        return getClaimAsString("nonce");
    }
}
