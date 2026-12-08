package stirling.software.proprietary.security.oauth2.client;

import java.io.Serializable;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/** Spring's {@code OAuth2AuthorizationRequest}: an authorization code request sent to the IdP. */
public final class OAuth2AuthorizationRequest implements Serializable {

    private String authorizationUri;
    private String clientId;
    private String redirectUri;
    private Set<String> scopes;
    private String state;
    private Map<String, Object> additionalParameters;
    private String authorizationRequestUri;
    private Map<String, Object> attributes;

    private OAuth2AuthorizationRequest() {}

    public String getAuthorizationUri() {
        return authorizationUri;
    }

    public String getClientId() {
        return clientId;
    }

    public String getRedirectUri() {
        return redirectUri;
    }

    public Set<String> getScopes() {
        return scopes;
    }

    public String getState() {
        return state;
    }

    public Map<String, Object> getAdditionalParameters() {
        return additionalParameters;
    }

    public Map<String, Object> getAttributes() {
        return attributes;
    }

    @SuppressWarnings("unchecked")
    public <T> T getAttribute(String name) {
        return (T) attributes.get(name);
    }

    public String getAuthorizationRequestUri() {
        return authorizationRequestUri;
    }

    public static Builder authorizationCode() {
        return new Builder();
    }

    public static Builder from(OAuth2AuthorizationRequest request) {
        return new Builder()
                .authorizationUri(request.authorizationUri)
                .clientId(request.clientId)
                .redirectUri(request.redirectUri)
                .scopes(request.scopes)
                .state(request.state)
                .additionalParameters(request.additionalParameters)
                .attributes(request.attributes);
    }

    public static final class Builder {
        private String authorizationUri;
        private String clientId;
        private String redirectUri;
        private Set<String> scopes;
        private String state;
        private final Map<String, Object> additionalParameters = new LinkedHashMap<>();
        private final Map<String, Object> attributes = new LinkedHashMap<>();

        private Builder() {}

        public Builder authorizationUri(String authorizationUri) {
            this.authorizationUri = authorizationUri;
            return this;
        }

        public Builder clientId(String clientId) {
            this.clientId = clientId;
            return this;
        }

        public Builder redirectUri(String redirectUri) {
            this.redirectUri = redirectUri;
            return this;
        }

        public Builder scopes(Set<String> scopes) {
            this.scopes = scopes == null ? null : new LinkedHashSet<>(scopes);
            return this;
        }

        public Builder scope(String... scope) {
            return scopes(scope == null ? null : new LinkedHashSet<>(java.util.List.of(scope)));
        }

        public Builder state(String state) {
            this.state = state;
            return this;
        }

        public Builder additionalParameters(Map<String, Object> parameters) {
            if (parameters != null) {
                additionalParameters.putAll(parameters);
            }
            return this;
        }

        public Builder additionalParameters(Consumer<Map<String, Object>> consumer) {
            consumer.accept(additionalParameters);
            return this;
        }

        public Builder attributes(Map<String, Object> attributes) {
            if (attributes != null) {
                this.attributes.putAll(attributes);
            }
            return this;
        }

        public Builder attributes(Consumer<Map<String, Object>> consumer) {
            consumer.accept(attributes);
            return this;
        }

        public OAuth2AuthorizationRequest build() {
            if (authorizationUri == null || authorizationUri.isEmpty()) {
                throw new IllegalArgumentException("authorizationUri cannot be empty");
            }
            if (clientId == null || clientId.isEmpty()) {
                throw new IllegalArgumentException("clientId cannot be empty");
            }
            OAuth2AuthorizationRequest r = new OAuth2AuthorizationRequest();
            r.authorizationUri = authorizationUri;
            r.clientId = clientId;
            r.redirectUri = redirectUri;
            r.scopes =
                    Collections.unmodifiableSet(
                            scopes == null ? new LinkedHashSet<>() : new LinkedHashSet<>(scopes));
            r.state = state;
            r.additionalParameters =
                    Collections.unmodifiableMap(new LinkedHashMap<>(additionalParameters));
            r.attributes = Collections.unmodifiableMap(new LinkedHashMap<>(attributes));
            r.authorizationRequestUri = buildRequestUri();
            return r;
        }

        private String buildRequestUri() {
            Map<String, String> params = new LinkedHashMap<>();
            params.put("response_type", "code");
            params.put("client_id", clientId);
            if (scopes != null && !scopes.isEmpty()) {
                params.put("scope", String.join(" ", scopes));
            }
            if (state != null) {
                params.put("state", state);
            }
            if (redirectUri != null) {
                params.put("redirect_uri", redirectUri);
            }
            additionalParameters.forEach((k, v) -> params.put(k, String.valueOf(v)));
            StringBuilder uri = new StringBuilder(authorizationUri);
            String fragment = "";
            int hash = uri.indexOf("#");
            if (hash >= 0) {
                fragment = uri.substring(hash);
                uri.setLength(hash);
            }
            char separator = uri.indexOf("?") >= 0 ? '&' : '?';
            for (Map.Entry<String, String> e : params.entrySet()) {
                uri.append(separator)
                        .append(encode(e.getKey()))
                        .append('=')
                        .append(encode(e.getValue()));
                separator = '&';
            }
            return uri.append(fragment).toString();
        }

        // RFC 3986 query encoding: spaces become %20, not '+'.
        private static String encode(String value) {
            return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
        }
    }
}
