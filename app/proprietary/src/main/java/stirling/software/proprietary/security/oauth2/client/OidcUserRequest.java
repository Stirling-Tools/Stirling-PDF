package stirling.software.proprietary.security.oauth2.client;

import java.util.Map;

/** An {@link OAuth2UserRequest} that also carries the validated ID token. */
public class OidcUserRequest extends OAuth2UserRequest {

    private final OidcIdToken idToken;

    public OidcUserRequest(
            ClientRegistration clientRegistration,
            OAuth2AccessToken accessToken,
            OidcIdToken idToken) {
        this(clientRegistration, accessToken, idToken, Map.of());
    }

    public OidcUserRequest(
            ClientRegistration clientRegistration,
            OAuth2AccessToken accessToken,
            OidcIdToken idToken,
            Map<String, Object> additionalParameters) {
        super(clientRegistration, accessToken, additionalParameters);
        if (idToken == null) {
            throw new IllegalArgumentException("idToken cannot be null");
        }
        this.idToken = idToken;
    }

    public OidcIdToken getIdToken() {
        return idToken;
    }
}
