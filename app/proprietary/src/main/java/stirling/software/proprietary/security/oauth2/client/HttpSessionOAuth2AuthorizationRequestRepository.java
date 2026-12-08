package stirling.software.proprietary.security.oauth2.client;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

/** Keeps the pending authorization request in the session, matched back by its state. */
public class HttpSessionOAuth2AuthorizationRequestRepository {

    static final String ATTRIBUTE =
            HttpSessionOAuth2AuthorizationRequestRepository.class.getName()
                    + ".AUTHORIZATION_REQUEST";

    public OAuth2AuthorizationRequest loadAuthorizationRequest(HttpServletRequest request) {
        String state = request.getParameter("state");
        if (state == null) {
            return null;
        }
        HttpSession session = request.getSession(false);
        if (session == null
                || !(session.getAttribute(ATTRIBUTE) instanceof OAuth2AuthorizationRequest saved)) {
            return null;
        }
        return state.equals(saved.getState()) ? saved : null;
    }

    public void saveAuthorizationRequest(
            OAuth2AuthorizationRequest authorizationRequest,
            HttpServletRequest request,
            HttpServletResponse response) {
        if (authorizationRequest == null) {
            removeAuthorizationRequest(request, response);
            return;
        }
        request.getSession().setAttribute(ATTRIBUTE, authorizationRequest);
    }

    public OAuth2AuthorizationRequest removeAuthorizationRequest(
            HttpServletRequest request, HttpServletResponse response) {
        OAuth2AuthorizationRequest saved = loadAuthorizationRequest(request);
        if (saved != null) {
            request.getSession().removeAttribute(ATTRIBUTE);
        }
        return saved;
    }
}
