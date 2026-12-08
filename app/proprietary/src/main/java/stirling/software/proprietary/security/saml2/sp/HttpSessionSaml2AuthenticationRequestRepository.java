package stirling.software.proprietary.security.saml2.sp;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

/** Spring's default: one pending AuthnRequest per session. */
public class HttpSessionSaml2AuthenticationRequestRepository
        implements Saml2AuthenticationRequestRepository<Saml2PostAuthenticationRequest> {

    static final String ATTRIBUTE =
            HttpSessionSaml2AuthenticationRequestRepository.class.getName()
                    + ".SAML2_AUTHN_REQUEST";

    @Override
    public Saml2PostAuthenticationRequest loadAuthenticationRequest(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session == null) {
            return null;
        }
        return session.getAttribute(ATTRIBUTE) instanceof Saml2PostAuthenticationRequest saved
                ? saved
                : null;
    }

    @Override
    public void saveAuthenticationRequest(
            Saml2PostAuthenticationRequest authenticationRequest,
            HttpServletRequest request,
            HttpServletResponse response) {
        if (authenticationRequest == null) {
            removeAuthenticationRequest(request, response);
            return;
        }
        request.getSession().setAttribute(ATTRIBUTE, authenticationRequest);
    }

    @Override
    public Saml2PostAuthenticationRequest removeAuthenticationRequest(
            HttpServletRequest request, HttpServletResponse response) {
        Saml2PostAuthenticationRequest saved = loadAuthenticationRequest(request);
        if (saved != null) {
            request.getSession().removeAttribute(ATTRIBUTE);
        }
        return saved;
    }
}
