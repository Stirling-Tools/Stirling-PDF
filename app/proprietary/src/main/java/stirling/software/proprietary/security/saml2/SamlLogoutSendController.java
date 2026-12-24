package stirling.software.proprietary.security.saml2;

import java.io.IOException;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.saml2.provider.service.authentication.logout.Saml2LogoutRequest;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2RelyingPartyInitiatedLogoutSuccessHandler;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.RequiredArgsConstructor;

import stirling.software.proprietary.security.service.SsoLogoutService;

// Serves the auto-submitting form that POSTs a prepared, signed LogoutRequest to the IdP. The
// frontend navigates here because an XHR cannot carry the browser to the IdP.
@Controller
@RequiredArgsConstructor
@ConditionalOnProperty(name = "security.saml2.enabled", havingValue = "true")
public class SamlLogoutSendController {

    private final SamlLogoutRequestStore store;
    private final SsoLogoutService ssoLogoutService;

    @GetMapping(SsoLogoutService.SAML_LOGOUT_SEND_PATH)
    public void send(
            @RequestParam("RelayState") String relayState,
            HttpServletRequest request,
            HttpServletResponse response)
            throws IOException {
        Saml2LogoutRequest logoutRequest = store.find(relayState);
        if (logoutRequest == null) {
            // Expired or already used: the local logout already happened, so just land
            response.sendRedirect(ssoLogoutService.samlLandingUrl(request));
            return;
        }
        Saml2RelyingPartyInitiatedLogoutSuccessHandler form =
                new Saml2RelyingPartyInitiatedLogoutSuccessHandler((req, auth) -> logoutRequest);
        form.setLogoutRequestRepository(store);
        // Spring's handler answers 401 without an Authentication; the user is already logged out
        form.onLogoutSuccess(
                request,
                response,
                UsernamePasswordAuthenticationToken.unauthenticated("saml-logout", ""));
    }
}
