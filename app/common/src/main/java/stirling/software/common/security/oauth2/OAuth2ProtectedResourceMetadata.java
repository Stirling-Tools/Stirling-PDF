package stirling.software.common.security.oauth2;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** RFC 9728 protected-resource metadata, built like Spring's builder (same claim names). */
public final class OAuth2ProtectedResourceMetadata {

    private final Map<String, Object> claims;

    private OAuth2ProtectedResourceMetadata(Map<String, Object> claims) {
        this.claims = Collections.unmodifiableMap(claims);
    }

    public Map<String, Object> getClaims() {
        return claims;
    }

    public static Builder builder() {
        return new Builder();
    }

    public static final class Builder {
        private final Map<String, Object> claims = new LinkedHashMap<>();

        public Builder resource(String resource) {
            claims.put("resource", resource);
            return this;
        }

        public Builder authorizationServer(String server) {
            list("authorization_servers").add(server);
            return this;
        }

        public Builder scope(String scope) {
            list("scopes_supported").add(scope);
            return this;
        }

        public Builder bearerMethod(String method) {
            list("bearer_methods_supported").add(method);
            return this;
        }

        public Builder resourceName(String name) {
            claims.put("resource_name", name);
            return this;
        }

        public Builder tlsClientCertificateBoundAccessTokens(boolean bound) {
            claims.put("tls_client_certificate_bound_access_tokens", bound);
            return this;
        }

        public Builder claim(String name, Object value) {
            claims.put(name, value);
            return this;
        }

        @SuppressWarnings("unchecked")
        private List<Object> list(String name) {
            return (List<Object>) claims.computeIfAbsent(name, k -> new ArrayList<>());
        }

        public OAuth2ProtectedResourceMetadata build() {
            if (claims.get("resource") == null) {
                throw new IllegalArgumentException("resource cannot be null");
            }
            return new OAuth2ProtectedResourceMetadata(new LinkedHashMap<>(claims));
        }
    }
}
