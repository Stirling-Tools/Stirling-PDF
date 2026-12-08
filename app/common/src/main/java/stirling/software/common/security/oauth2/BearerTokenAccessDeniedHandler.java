package stirling.software.common.security.oauth2;

import java.util.LinkedHashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.AccessDeniedException;
import stirling.software.common.security.AccessDeniedHandler;
import stirling.software.common.security.JwtAuthenticationToken;
import stirling.software.common.security.SecurityContextHolder;

/** Spring's RFC 6750 access-denied handler: 403 with an insufficient_scope challenge. */
public final class BearerTokenAccessDeniedHandler implements AccessDeniedHandler {

    private String realmName;

    public void setRealmName(String realmName) {
        this.realmName = realmName;
    }

    @Override
    public void handle(
            HttpServletRequest request, HttpServletResponse response, AccessDeniedException ex) {
        Map<String, String> parameters = new LinkedHashMap<>();
        if (realmName != null) {
            parameters.put("realm", realmName);
        }
        if (SecurityContextHolder.getContext().getAuthentication()
                instanceof JwtAuthenticationToken) {
            parameters.put("error", "insufficient_scope");
            parameters.put(
                    "error_description",
                    "The request requires higher privileges than provided by the access token.");
            parameters.put("error_uri", "https://tools.ietf.org/html/rfc6750#section-3.1");
        }
        response.addHeader(
                "WWW-Authenticate", BearerTokenAuthenticationEntryPoint.challenge(parameters));
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
    }
}
