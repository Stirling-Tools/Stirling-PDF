package stirling.software.proprietary.security.saml2;

import java.time.Duration;

import org.springframework.security.saml2.provider.service.authentication.logout.Saml2LogoutRequest;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2LogoutRequestRepository;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

// Keyed by RelayState, not the HTTP session: the IdP's cross-site POST back may not carry the
// session cookie, and API logouts are stateless. Same approach as the AuthnRequest store.
public class SamlLogoutRequestStore implements Saml2LogoutRequestRepository {

    private static final String RELAY_STATE = "RelayState";

    private final Cache<String, Saml2LogoutRequest> requests =
            Caffeine.newBuilder()
                    .expireAfterWrite(Duration.ofMinutes(10))
                    .maximumSize(10_000)
                    .build();

    @Override
    public Saml2LogoutRequest loadLogoutRequest(HttpServletRequest request) {
        return find(request.getParameter(RELAY_STATE));
    }

    @Override
    public void saveLogoutRequest(
            Saml2LogoutRequest logoutRequest,
            HttpServletRequest request,
            HttpServletResponse response) {
        if (logoutRequest != null && logoutRequest.getRelayState() != null) {
            requests.put(logoutRequest.getRelayState(), logoutRequest);
        }
    }

    @Override
    public Saml2LogoutRequest removeLogoutRequest(
            HttpServletRequest request, HttpServletResponse response) {
        String relayState = request.getParameter(RELAY_STATE);
        Saml2LogoutRequest logoutRequest = find(relayState);
        if (logoutRequest != null) {
            requests.invalidate(relayState);
        }
        return logoutRequest;
    }

    public Saml2LogoutRequest find(String relayState) {
        return relayState == null ? null : requests.getIfPresent(relayState);
    }
}
