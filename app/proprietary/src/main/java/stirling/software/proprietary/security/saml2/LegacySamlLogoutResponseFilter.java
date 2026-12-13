package stirling.software.proprietary.security.saml2;

import java.io.IOException;

import org.springframework.web.filter.OncePerRequestFilter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.proprietary.security.service.SsoLogoutService;

// Older SP metadata sent IdP LogoutResponses to POST /login, a GET-only page. Land those users
// on the login page; the local logout already happened before the IdP was called.
public class LegacySamlLogoutResponseFilter extends OncePerRequestFilter {

    private final SsoLogoutService ssoLogoutService;

    public LegacySamlLogoutResponseFilter(SsoLogoutService ssoLogoutService) {
        this.ssoLogoutService = ssoLogoutService;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !"POST".equalsIgnoreCase(request.getMethod())
                || !"/login".equals(path)
                || request.getParameter("SAMLResponse") == null;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        response.setStatus(HttpServletResponse.SC_SEE_OTHER);
        response.setHeader("Location", ssoLogoutService.samlLandingUrl(request));
    }
}
