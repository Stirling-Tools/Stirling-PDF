package stirling.software.proprietary.security.oauth2.client;

import jakarta.servlet.http.HttpServletRequest;

/** Builds the authorization request for a login, or null when the request is not one. */
public interface OAuth2AuthorizationRequestResolver {

    OAuth2AuthorizationRequest resolve(HttpServletRequest request);

    OAuth2AuthorizationRequest resolve(HttpServletRequest request, String clientRegistrationId);
}
