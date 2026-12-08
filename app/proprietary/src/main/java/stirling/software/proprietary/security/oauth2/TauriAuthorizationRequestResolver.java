package stirling.software.proprietary.security.oauth2;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.proprietary.security.oauth2.client.ClientRegistrationRepository;
import stirling.software.proprietary.security.oauth2.client.DefaultOAuth2AuthorizationRequestResolver;
import stirling.software.proprietary.security.oauth2.client.OAuth2AuthorizationRequest;
import stirling.software.proprietary.security.oauth2.client.OAuth2AuthorizationRequestResolver;

public class TauriAuthorizationRequestResolver implements OAuth2AuthorizationRequestResolver {

    private static final String TAURI_STATE_PREFIX = "tauri:";

    private final OAuth2AuthorizationRequestResolver delegate;

    public TauriAuthorizationRequestResolver(
            ClientRegistrationRepository clientRegistrationRepository) {
        this.delegate =
                new DefaultOAuth2AuthorizationRequestResolver(
                        clientRegistrationRepository, "/oauth2/authorization");
    }

    @Override
    public OAuth2AuthorizationRequest resolve(HttpServletRequest request) {
        return customize(request, delegate.resolve(request));
    }

    @Override
    public OAuth2AuthorizationRequest resolve(
            HttpServletRequest request, String clientRegistrationId) {
        return customize(request, delegate.resolve(request, clientRegistrationId));
    }

    private OAuth2AuthorizationRequest customize(
            HttpServletRequest request, OAuth2AuthorizationRequest authorizationRequest) {
        if (authorizationRequest == null) {
            return null;
        }
        String tauriParam = request.getParameter("tauri");
        if (!"1".equals(tauriParam)) {
            return authorizationRequest;
        }

        String state = authorizationRequest.getState();
        if (state == null || state.startsWith(TAURI_STATE_PREFIX)) {
            return authorizationRequest;
        }

        // Extract nonce from request for CSRF protection
        String nonce = request.getParameter("nonce");
        String customState = TAURI_STATE_PREFIX + state;
        if (nonce != null && !nonce.isBlank()) {
            customState = customState + ":" + nonce;
        }

        return OAuth2AuthorizationRequest.from(authorizationRequest).state(customState).build();
    }
}
