package stirling.software.proprietary.security.oauth2.client;

import java.io.Serializable;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

/** An OAuth 2.0 access token returned by the token endpoint. */
public class OAuth2AccessToken implements Serializable {

    /** Token type; only bearer tokens are supported. */
    public record TokenType(String value) implements Serializable {
        public static final TokenType BEARER = new TokenType("Bearer");

        public String getValue() {
            return value;
        }
    }

    private final TokenType tokenType;
    private final String tokenValue;
    private final Instant issuedAt;
    private final Instant expiresAt;
    private final Set<String> scopes;

    public OAuth2AccessToken(
            TokenType tokenType, String tokenValue, Instant issuedAt, Instant expiresAt) {
        this(tokenType, tokenValue, issuedAt, expiresAt, Set.of());
    }

    public OAuth2AccessToken(
            TokenType tokenType,
            String tokenValue,
            Instant issuedAt,
            Instant expiresAt,
            Set<String> scopes) {
        if (tokenType == null) {
            throw new IllegalArgumentException("tokenType cannot be null");
        }
        if (tokenValue == null || tokenValue.isEmpty()) {
            throw new IllegalArgumentException("tokenValue cannot be empty");
        }
        this.tokenType = tokenType;
        this.tokenValue = tokenValue;
        this.issuedAt = issuedAt;
        this.expiresAt = expiresAt;
        this.scopes =
                Collections.unmodifiableSet(
                        scopes == null ? new LinkedHashSet<>() : new LinkedHashSet<>(scopes));
    }

    public TokenType getTokenType() {
        return tokenType;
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

    public Set<String> getScopes() {
        return scopes;
    }
}
