package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;

/** Session fixation protection on login; STATELESS chains use {@link #NONE}. */
@FunctionalInterface
public interface SessionAuthenticationStrategy {

    void onAuthentication(
            Authentication authentication,
            HttpServletRequest request,
            HttpServletResponse response);

    SessionAuthenticationStrategy NONE = (a, req, res) -> {};

    /** Spring's default {@code ChangeSessionIdAuthenticationStrategy}. */
    SessionAuthenticationStrategy CHANGE_SESSION_ID =
            (a, req, res) -> {
                if (req.getSession(false) != null) {
                    req.changeSessionId();
                }
            };
}
