package stirling.software.proprietary.security.saml2.sp;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Stores the pending AuthnRequest between the redirect and the IdP response. */
public interface Saml2AuthenticationRequestRepository<T extends Saml2PostAuthenticationRequest> {

    T loadAuthenticationRequest(HttpServletRequest request);

    void saveAuthenticationRequest(
            T authenticationRequest, HttpServletRequest request, HttpServletResponse response);

    T removeAuthenticationRequest(HttpServletRequest request, HttpServletResponse response);
}
