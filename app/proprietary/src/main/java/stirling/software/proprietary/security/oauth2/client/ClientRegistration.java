package stirling.software.proprietary.security.oauth2.client;

import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/** Spring's {@code ClientRegistration}: one OAuth 2.0 / OIDC client and its provider endpoints. */
public final class ClientRegistration {

    private String registrationId;
    private String clientId;
    private String clientSecret;
    private ClientAuthenticationMethod clientAuthenticationMethod;
    private AuthorizationGrantType authorizationGrantType;
    private String redirectUri;
    private Set<String> scopes = Set.of();
    private ProviderDetails providerDetails = new ProviderDetails();
    private String clientName;

    private ClientRegistration() {}

    public String getRegistrationId() {
        return registrationId;
    }

    public String getClientId() {
        return clientId;
    }

    public String getClientSecret() {
        return clientSecret;
    }

    public ClientAuthenticationMethod getClientAuthenticationMethod() {
        return clientAuthenticationMethod;
    }

    public AuthorizationGrantType getAuthorizationGrantType() {
        return authorizationGrantType;
    }

    public String getRedirectUri() {
        return redirectUri;
    }

    public Set<String> getScopes() {
        return scopes;
    }

    public ProviderDetails getProviderDetails() {
        return providerDetails;
    }

    public String getClientName() {
        return clientName;
    }

    public static Builder withRegistrationId(String registrationId) {
        return new Builder(registrationId);
    }

    public static Builder withClientRegistration(ClientRegistration registration) {
        return new Builder(registration);
    }

    @Override
    public String toString() {
        return "ClientRegistration{registrationId='"
                + registrationId
                + "', clientId='"
                + clientId
                + "', clientName='"
                + clientName
                + "', scopes="
                + scopes
                + "}";
    }

    /** Provider endpoints and metadata. */
    public static final class ProviderDetails {
        private String authorizationUri;
        private String tokenUri;
        private UserInfoEndpoint userInfoEndpoint = new UserInfoEndpoint(null, null);
        private String jwkSetUri;
        private String issuerUri;
        private Map<String, Object> configurationMetadata = Map.of();

        public String getAuthorizationUri() {
            return authorizationUri;
        }

        public String getTokenUri() {
            return tokenUri;
        }

        public UserInfoEndpoint getUserInfoEndpoint() {
            return userInfoEndpoint;
        }

        public String getJwkSetUri() {
            return jwkSetUri;
        }

        public String getIssuerUri() {
            return issuerUri;
        }

        public Map<String, Object> getConfigurationMetadata() {
            return configurationMetadata;
        }

        /** The user info endpoint and the attribute holding the user's name. */
        public record UserInfoEndpoint(String uri, String userNameAttributeName) {
            public String getUri() {
                return uri;
            }

            public String getUserNameAttributeName() {
                return userNameAttributeName;
            }
        }
    }

    public static final class Builder {
        private String registrationId;
        private String clientId;
        private String clientSecret;
        private ClientAuthenticationMethod clientAuthenticationMethod;
        private AuthorizationGrantType authorizationGrantType;
        private String redirectUri;
        private Set<String> scopes;
        private String authorizationUri;
        private String tokenUri;
        private String userInfoUri;
        private String userNameAttributeName;
        private String jwkSetUri;
        private String issuerUri;
        private Map<String, Object> configurationMetadata = Collections.emptyMap();
        private String clientName;

        private Builder(String registrationId) {
            this.registrationId = registrationId;
        }

        private Builder(ClientRegistration r) {
            this.registrationId = r.registrationId;
            this.clientId = r.clientId;
            this.clientSecret = r.clientSecret;
            this.clientAuthenticationMethod = r.clientAuthenticationMethod;
            this.authorizationGrantType = r.authorizationGrantType;
            this.redirectUri = r.redirectUri;
            this.scopes = new LinkedHashSet<>(r.scopes);
            this.authorizationUri = r.providerDetails.authorizationUri;
            this.tokenUri = r.providerDetails.tokenUri;
            this.userInfoUri = r.providerDetails.userInfoEndpoint.uri();
            this.userNameAttributeName = r.providerDetails.userInfoEndpoint.userNameAttributeName();
            this.jwkSetUri = r.providerDetails.jwkSetUri;
            this.issuerUri = r.providerDetails.issuerUri;
            this.configurationMetadata = r.providerDetails.configurationMetadata;
            this.clientName = r.clientName;
        }

        public Builder registrationId(String registrationId) {
            this.registrationId = registrationId;
            return this;
        }

        public Builder clientId(String clientId) {
            this.clientId = clientId;
            return this;
        }

        public Builder clientSecret(String clientSecret) {
            this.clientSecret = clientSecret;
            return this;
        }

        public Builder clientAuthenticationMethod(ClientAuthenticationMethod method) {
            this.clientAuthenticationMethod = method;
            return this;
        }

        public Builder authorizationGrantType(AuthorizationGrantType grantType) {
            this.authorizationGrantType = grantType;
            return this;
        }

        public Builder redirectUri(String redirectUri) {
            this.redirectUri = redirectUri;
            return this;
        }

        public Builder scope(String... scope) {
            return scope(scope == null ? null : java.util.Arrays.asList(scope));
        }

        public Builder scope(Collection<String> scope) {
            this.scopes = scope == null ? null : new LinkedHashSet<>(scope);
            return this;
        }

        public Builder authorizationUri(String authorizationUri) {
            this.authorizationUri = authorizationUri;
            return this;
        }

        public Builder tokenUri(String tokenUri) {
            this.tokenUri = tokenUri;
            return this;
        }

        public Builder userInfoUri(String userInfoUri) {
            this.userInfoUri = userInfoUri;
            return this;
        }

        public Builder userNameAttributeName(String userNameAttributeName) {
            this.userNameAttributeName = userNameAttributeName;
            return this;
        }

        public Builder jwkSetUri(String jwkSetUri) {
            this.jwkSetUri = jwkSetUri;
            return this;
        }

        public Builder issuerUri(String issuerUri) {
            this.issuerUri = issuerUri;
            return this;
        }

        public Builder providerConfigurationMetadata(Map<String, Object> metadata) {
            this.configurationMetadata =
                    metadata == null ? Map.of() : new LinkedHashMap<>(metadata);
            return this;
        }

        public Builder clientName(String clientName) {
            this.clientName = clientName;
            return this;
        }

        public ClientRegistration build() {
            if (registrationId == null || registrationId.isEmpty()) {
                throw new IllegalArgumentException("registrationId cannot be empty");
            }
            if (!AuthorizationGrantType.AUTHORIZATION_CODE.equals(authorizationGrantType)) {
                throw new IllegalArgumentException(
                        "authorizationGrantType must be authorization_code");
            }
            if (clientId == null || clientId.isEmpty()) {
                throw new IllegalArgumentException("clientId cannot be empty");
            }
            if (redirectUri == null || redirectUri.isEmpty()) {
                throw new IllegalArgumentException("redirectUri cannot be empty");
            }
            if (authorizationUri == null || authorizationUri.isEmpty()) {
                throw new IllegalArgumentException("authorizationUri cannot be empty");
            }
            if (tokenUri == null || tokenUri.isEmpty()) {
                throw new IllegalArgumentException("tokenUri cannot be empty");
            }
            if (scopes != null) {
                for (String scope : scopes) {
                    if (!validScope(scope)) {
                        throw new IllegalArgumentException(
                                "scope \"" + scope + "\" contains invalid characters");
                    }
                }
            }
            ClientRegistration r = new ClientRegistration();
            r.registrationId = registrationId;
            r.clientId = clientId;
            r.clientSecret = clientSecret == null ? "" : clientSecret;
            r.clientAuthenticationMethod = authenticationMethod();
            r.authorizationGrantType = authorizationGrantType;
            r.redirectUri = redirectUri;
            r.scopes =
                    scopes == null
                            ? Set.of()
                            : Collections.unmodifiableSet(new LinkedHashSet<>(scopes));
            r.providerDetails.authorizationUri = authorizationUri;
            r.providerDetails.tokenUri = tokenUri;
            r.providerDetails.userInfoEndpoint =
                    new ProviderDetails.UserInfoEndpoint(userInfoUri, userNameAttributeName);
            r.providerDetails.jwkSetUri = jwkSetUri;
            r.providerDetails.issuerUri = issuerUri;
            r.providerDetails.configurationMetadata =
                    Collections.unmodifiableMap(new LinkedHashMap<>(configurationMetadata));
            r.clientName =
                    clientName != null && !clientName.isEmpty() ? clientName : registrationId;
            return r;
        }

        // Spring: a public client without a secret uses "none", otherwise client_secret_basic.
        private ClientAuthenticationMethod authenticationMethod() {
            if (clientAuthenticationMethod != null) {
                return clientAuthenticationMethod;
            }
            return clientSecret == null || clientSecret.isEmpty()
                    ? ClientAuthenticationMethod.NONE
                    : ClientAuthenticationMethod.CLIENT_SECRET_BASIC;
        }

        // RFC 6749 scope-token: %x21 / %x23-5B / %x5D-7E.
        private static boolean validScope(String scope) {
            if (scope == null) {
                return true;
            }
            for (int i = 0; i < scope.length(); i++) {
                char c = scope.charAt(i);
                if (!(c == 0x21 || (c >= 0x23 && c <= 0x5B) || (c >= 0x5D && c <= 0x7E))) {
                    return false;
                }
            }
            return true;
        }
    }
}
