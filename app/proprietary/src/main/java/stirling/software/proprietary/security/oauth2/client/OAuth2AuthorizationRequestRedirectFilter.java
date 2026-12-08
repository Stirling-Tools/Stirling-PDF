package stirling.software.proprietary.security.oauth2.client;

import java.io.IOException;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.security.web.DefaultRedirectStrategy;
import stirling.software.common.security.web.RedirectStrategy;

/** Sends the browser to the IdP for {@code /oauth2/authorization/{registrationId}}. */
@Slf4j
public class OAuth2AuthorizationRequestRedirectFilter implements Filter {

    private final OAuth2AuthorizationRequestResolver resolver;
    private final HttpSessionOAuth2AuthorizationRequestRepository repository;
    private final RedirectStrategy redirectStrategy = new DefaultRedirectStrategy();

    public OAuth2AuthorizationRequestRedirectFilter(
            OAuth2AuthorizationRequestResolver resolver,
            HttpSessionOAuth2AuthorizationRequestRepository repository) {
        this.resolver = resolver;
        this.repository = repository;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        try {
            OAuth2AuthorizationRequest authorizationRequest = resolver.resolve(request);
            if (authorizationRequest != null) {
                repository.saveAuthorizationRequest(authorizationRequest, request, response);
                redirectStrategy.sendRedirect(
                        request, response, authorizationRequest.getAuthorizationRequestUri());
                return;
            }
        } catch (Exception ex) {
            // Spring answers an unresolvable authorization request with a bare 500.
            log.error("Authorization Request failed: {}", ex.toString(), ex);
            response.sendError(500, "Internal Server Error");
            return;
        }
        chain.doFilter(request, response);
    }
}
