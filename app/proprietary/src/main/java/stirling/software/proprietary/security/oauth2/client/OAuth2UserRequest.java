package stirling.software.proprietary.security.oauth2.client;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** The registration and access token used to load an OAuth 2.0 user. */
public class OAuth2UserRequest {

    private final ClientRegistration clientRegistration;
    private final OAuth2AccessToken accessToken;
    private final Map<String, Object> additionalParameters;

    public OAuth2UserRequest(ClientRegistration clientRegistration, OAuth2AccessToken accessToken) {
        this(clientRegistration, accessToken, Map.of());
    }

    public OAuth2UserRequest(
            ClientRegistration clientRegistration,
            OAuth2AccessToken accessToken,
            Map<String, Object> additionalParameters) {
        if (clientRegistration == null) {
            throw new IllegalArgumentException("clientRegistration cannot be null");
        }
        if (accessToken == null) {
            throw new IllegalArgumentException("accessToken cannot be null");
        }
        this.clientRegistration = clientRegistration;
        this.accessToken = accessToken;
        this.additionalParameters =
                Collections.unmodifiableMap(
                        new LinkedHashMap<>(
                                additionalParameters == null ? Map.of() : additionalParameters));
    }

    public ClientRegistration getClientRegistration() {
        return clientRegistration;
    }

    public OAuth2AccessToken getAccessToken() {
        return accessToken;
    }

    public Map<String, Object> getAdditionalParameters() {
        return additionalParameters;
    }
}
