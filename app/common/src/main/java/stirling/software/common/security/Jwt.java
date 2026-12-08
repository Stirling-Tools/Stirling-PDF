package stirling.software.common.security;

import java.io.Serializable;
import java.net.URL;
import java.time.Instant;
import java.util.Collection;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/** A decoded, validated JSON Web Token: headers, claims and the original compact form. */
public class Jwt implements Serializable {

    private final String tokenValue;
    private final Instant issuedAt;
    private final Instant expiresAt;
    private final Map<String, Object> headers;
    private final Map<String, Object> claims;

    public Jwt(
            String tokenValue,
            Instant issuedAt,
            Instant expiresAt,
            Map<String, Object> headers,
            Map<String, Object> claims) {
        if (tokenValue == null || tokenValue.isEmpty()) {
            throw new IllegalArgumentException("tokenValue cannot be empty");
        }
        if (claims == null || claims.isEmpty()) {
            throw new IllegalArgumentException("claims cannot be empty");
        }
        this.tokenValue = tokenValue;
        this.issuedAt = issuedAt;
        this.expiresAt = expiresAt;
        this.headers =
                Collections.unmodifiableMap(
                        new LinkedHashMap<>(headers == null ? Map.of() : headers));
        this.claims = Collections.unmodifiableMap(new LinkedHashMap<>(claims));
    }

    public String getTokenValue() {
        return tokenValue;
    }

    public Instant getIssuedAt() {
        return issuedAt != null ? issuedAt : getClaimAsInstant("iat");
    }

    public Instant getExpiresAt() {
        return expiresAt != null ? expiresAt : getClaimAsInstant("exp");
    }

    public Instant getNotBefore() {
        return getClaimAsInstant("nbf");
    }

    public Map<String, Object> getHeaders() {
        return headers;
    }

    public Map<String, Object> getClaims() {
        return claims;
    }

    public boolean hasClaim(String name) {
        return claims.get(name) != null;
    }

    @SuppressWarnings("unchecked")
    public <T> T getClaim(String name) {
        return (T) claims.get(name);
    }

    public String getClaimAsString(String name) {
        Object v = claims.get(name);
        return v == null ? null : v.toString();
    }

    public Boolean getClaimAsBoolean(String name) {
        Object v = claims.get(name);
        if (v == null) {
            return null;
        }
        return v instanceof Boolean b ? b : Boolean.valueOf(v.toString());
    }

    public Instant getClaimAsInstant(String name) {
        Object v = claims.get(name);
        if (v == null) {
            return null;
        }
        if (v instanceof Instant i) {
            return i;
        }
        if (v instanceof Date d) {
            return d.toInstant();
        }
        if (v instanceof Number n) {
            return Instant.ofEpochSecond(n.longValue());
        }
        return Instant.parse(v.toString());
    }

    public List<String> getClaimAsStringList(String name) {
        Object v = claims.get(name);
        if (v == null) {
            return null;
        }
        if (v instanceof Collection<?> c) {
            return c.stream().map(String::valueOf).toList();
        }
        return List.of(v.toString());
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> getClaimAsMap(String name) {
        Object v = claims.get(name);
        return v instanceof Map<?, ?> m ? (Map<String, Object>) m : null;
    }

    public URL getClaimAsURL(String name) {
        String v = getClaimAsString(name);
        try {
            return v == null ? null : java.net.URI.create(v).toURL();
        } catch (Exception e) {
            throw new IllegalArgumentException("Claim " + name + " is not a URL", e);
        }
    }

    public String getSubject() {
        return getClaimAsString("sub");
    }

    public String getId() {
        return getClaimAsString("jti");
    }

    public URL getIssuer() {
        return getClaimAsURL("iss");
    }

    public List<String> getAudience() {
        return getClaimAsStringList("aud");
    }

    public static Builder withTokenValue(String tokenValue) {
        return new Builder(tokenValue);
    }

    /** Builder mirroring the decoded-token construction tests and decoders use. */
    public static final class Builder {
        private final String tokenValue;
        private final Map<String, Object> headers = new LinkedHashMap<>();
        private final Map<String, Object> claims = new LinkedHashMap<>();

        private Builder(String tokenValue) {
            this.tokenValue = tokenValue;
        }

        public Builder header(String name, Object value) {
            headers.put(name, value);
            return this;
        }

        public Builder headers(Consumer<Map<String, Object>> consumer) {
            consumer.accept(headers);
            return this;
        }

        public Builder claim(String name, Object value) {
            claims.put(name, value);
            return this;
        }

        public Builder claims(Consumer<Map<String, Object>> consumer) {
            consumer.accept(claims);
            return this;
        }

        public Builder subject(String subject) {
            return claim("sub", subject);
        }

        public Builder issuer(String issuer) {
            return claim("iss", issuer);
        }

        public Builder audience(Collection<String> audience) {
            return claim("aud", audience);
        }

        public Builder jti(String jti) {
            return claim("jti", jti);
        }

        public Builder issuedAt(Instant issuedAt) {
            return claim("iat", issuedAt);
        }

        public Builder expiresAt(Instant expiresAt) {
            return claim("exp", expiresAt);
        }

        public Builder notBefore(Instant notBefore) {
            return claim("nbf", notBefore);
        }

        public Jwt build() {
            Instant iat = toInstant(claims.get("iat"));
            Instant exp = toInstant(claims.get("exp"));
            return new Jwt(tokenValue, iat, exp, headers, claims);
        }

        private static Instant toInstant(Object v) {
            if (v instanceof Instant i) {
                return i;
            }
            if (v instanceof Number n) {
                return Instant.ofEpochSecond(n.longValue());
            }
            if (v instanceof Date d) {
                return d.toInstant();
            }
            return null;
        }
    }
}
